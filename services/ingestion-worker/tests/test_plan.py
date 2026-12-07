import pytest

from src.config import IngestionConfig, RepoSpec
from src.github_fetcher import GitHubNotFoundError, GitHubRateLimitError, RateLimit, RepoFile, RepoMetadata
from src.plan import (
    IngestionPlan,
    RepoPlan,
    format_report,
    plan_ingestion,
    quota_sufficient,
)


class FakeFetcher:
    def __init__(self, sizes_by_repo, metadata=None, errors=None):
        self.sizes_by_repo = sizes_by_repo  # {"a/b": [bytes, bytes, ...]}
        self.metadata = metadata or {}
        self.errors = errors or {}

    def get_repo_metadata(self, owner, name):
        full = f"{owner}/{name}"
        if full in self.errors:
            raise self.errors[full]
        return self.metadata.get(full, RepoMetadata())

    def list_files(self, repo, config):
        return [RepoFile(f"f{i}.py", s) for i, s in enumerate(self.sizes_by_repo[repo.full_name])]


def make_config(*names):
    return IngestionConfig(
        repos=[RepoSpec(owner=n.split("/")[0], name=n.split("/")[1]) for n in names],
        include_extensions={".py"},
        exclude_path_fragments=[],
        max_file_size_bytes=1000,
    )


def test_plan_counts_files_kilobytes_and_requests():
    fetcher = FakeFetcher(
        {"a/x": [1024, 1024, 2048], "b/y": [512]},
        metadata={"a/x": RepoMetadata(stars=9, pushed_at="2026-12-01T00:00:00Z")},
    )
    plan = plan_ingestion(fetcher, make_config("a/x", "b/y"))

    x, y = plan.repos
    assert (x.repo, x.stars, x.files, x.kilobytes) == ("a/x", 9, 3, 4)
    assert x.requests == 2 + 3  # repo info + tree + one per file
    assert y.requests == 2 + 1
    assert plan.files == 4
    assert plan.requests_needed == 8


def test_plan_respects_only_repos_and_max_files_like_a_real_run():
    fetcher = FakeFetcher({"a/x": [10] * 10, "b/y": [10] * 10})
    plan = plan_ingestion(fetcher, make_config("a/x", "b/y"), only_repos={"b/y"}, max_files_per_repo=3)
    assert [r.repo for r in plan.repos] == ["b/y"]
    assert plan.repos[0].files == 3


def test_missing_repo_is_reported_not_fatal():
    fetcher = FakeFetcher({"b/y": [10]}, errors={"a/gone": GitHubNotFoundError("404")})
    plan = plan_ingestion(fetcher, make_config("a/gone", "b/y"))
    assert plan.failed == ["a/gone"]
    assert [r.repo for r in plan.repos] == ["b/y"]


def test_rate_limit_error_propagates():
    fetcher = FakeFetcher({}, errors={"a/x": GitHubRateLimitError("slow down")})
    with pytest.raises(GitHubRateLimitError):
        plan_ingestion(fetcher, make_config("a/x"))


def _plan(files=100):
    return IngestionPlan(repos=[RepoPlan("a/x", 5, "2026-12-01T00:00:00Z", files, 12)])


@pytest.mark.parametrize(
    ("remaining", "ok"),
    [(102, True), (103, True), (101, False), (0, False)],  # needs 2 + 100 = 102
)
def test_quota_sufficient_boundary(remaining, ok):
    assert quota_sufficient(_plan(100), RateLimit(5000, remaining, 0)) is ok


def test_report_says_ok_and_shows_each_repo():
    report = format_report(_plan(100), RateLimit(5000, 4000, 1_800_000_000))
    assert "a/x" in report and "2026-12-01" in report
    assert "total: 1 repos, 100 files -> 102 GitHub requests" in report
    assert "4000/5000 remaining" in report
    assert "verdict: OK" in report


def test_report_says_how_short_the_quota_is_and_what_to_do():
    report = format_report(_plan(100), RateLimit(60, 40, 1_800_000_000))
    assert "NOT ENOUGH quota (short by 62)" in report
    assert "GITHUB_TOKEN" in report


def test_report_lists_repos_that_were_not_found():
    plan = _plan(1)
    plan.failed.append("o/gone")
    assert "o/gone" in format_report(plan, RateLimit(5000, 5000, 0))
