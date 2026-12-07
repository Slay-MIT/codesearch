import base64

import pytest
import responses

from src.config import IngestionConfig, RepoSpec
from src.github_fetcher import (
    GitHubNotFoundError,
    GitHubRateLimitError,
    GitHubRepoFetcher,
    RateLimit,
    RepoMetadata,
    is_excluded,
)

REPO = RepoSpec(owner="psf", name="requests", languages=["py"])
CONFIG = IngestionConfig(
    repos=[REPO],
    include_extensions={".py", ".md"},
    exclude_path_fragments=["tests/", "node_modules/"],
    max_file_size_bytes=1000,
)


@responses.activate
def test_list_files_filters_by_extension_path_and_size():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests",
        json={"default_branch": "main"},
        status=200,
    )
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests/git/trees/main",
        json={
            "tree": [
                {"path": "requests/api.py", "type": "blob", "size": 500},
                {"path": "requests/api.rb", "type": "blob", "size": 500},  # wrong ext
                {"path": "tests/test_api.py", "type": "blob", "size": 500},  # excluded path
                {"path": "requests/huge.py", "type": "blob", "size": 5000},  # too big
                {"path": "requests/sub", "type": "tree", "size": 0},  # not a blob
                {"path": "README.md", "type": "blob", "size": 200},
            ]
        },
        status=200,
    )

    fetcher = GitHubRepoFetcher()
    files = fetcher.list_files(REPO, CONFIG)
    paths = {f.path for f in files}

    assert paths == {"requests/api.py", "README.md"}


@pytest.mark.parametrize(
    ("path", "patterns", "excluded"),
    [
        # directory patterns match whole segments, at any depth
        ("test/a.py", ["test/"], True),
        ("pkg/test/a.py", ["test/"], True),
        ("docs/api/test/deep/a.py", ["test/"], True),
        # ...and must not match inside a longer name (the old substring bug)
        ("latest/a.py", ["test/"], False),
        ("src/pytest/a.py", ["test/"], False),
        ("rebuild/a.py", ["build/"], False),
        ("src/contest/a.py", ["tests/", "test/"], False),
        # a file that merely contains the name is not a directory
        ("src/test.py", ["test/"], False),
        # the .github/ vs .git/ case from the zip-exclude incident
        (".github/ISSUE_TEMPLATE.md", [".git/"], False),
        (".github/ISSUE_TEMPLATE.md", [".github/"], True),
        # multi-segment directory pattern
        ("a/b/c.py", ["a/b/"], True),
        ("x/a/b/c.py", ["a/b/"], True),
        ("a/xb/c.py", ["a/b/"], False),
        # patterns without a trailing slash are filename suffixes
        ("pkg/router_test.go", ["_test.go"], True),
        ("pkg/router.go", ["_test.go"], False),
        ("src/a.d.ts", [".d.ts"], True),
        ("src/a.ts", [".d.ts"], False),
        # no patterns, nothing excluded
        ("anything/at/all.py", [], False),
    ],
)
def test_is_excluded(path, patterns, excluded):
    assert is_excluded(path, patterns) is excluded


@responses.activate
def test_list_files_does_not_drop_lookalike_directories():
    """Regression: 'tests/' used to be a substring match, so it also dropped e.g. 'latests/'."""
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests",
        json={"default_branch": "main"},
        status=200,
    )
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests/git/trees/main",
        json={
            "tree": [
                {"path": "tests/test_api.py", "type": "blob", "size": 5},
                {"path": "pkg/tests/test_b.py", "type": "blob", "size": 5},
                {"path": "latests/keep.py", "type": "blob", "size": 5},
            ]
        },
        status=200,
    )
    files = GitHubRepoFetcher().list_files(REPO, CONFIG)
    assert [f.path for f in files] == ["latests/keep.py"]


@responses.activate
def test_get_rate_limit_reads_core_quota():
    responses.add(
        responses.GET,
        "https://api.github.com/rate_limit",
        json={"resources": {"core": {"limit": 60, "remaining": 41, "reset": 1_800_000_000}}},
        status=200,
    )
    assert GitHubRepoFetcher().get_rate_limit() == RateLimit(
        limit=60, remaining=41, reset=1_800_000_000
    )


@responses.activate
def test_repo_metadata_and_default_branch_share_one_api_call():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests",
        json={"default_branch": "main", "stargazers_count": 52000, "pushed_at": "2026-11-30T10:00:00Z"},
        status=200,
    )
    fetcher = GitHubRepoFetcher()
    meta = fetcher.get_repo_metadata("psf", "requests")
    assert meta == RepoMetadata(stars=52000, pushed_at="2026-11-30T10:00:00Z")
    assert fetcher._get_default_branch("psf", "requests") == "main"
    assert len(responses.calls) == 1  # cached: no second request


@responses.activate
def test_repo_metadata_defaults_when_fields_missing_or_null():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/a/b",
        json={"default_branch": "main", "pushed_at": None},
        status=200,
    )
    assert GitHubRepoFetcher().get_repo_metadata("a", "b") == RepoMetadata(stars=0, pushed_at="")


@responses.activate
def test_fetch_file_content_decodes_base64():
    original = "print('hello world')"
    encoded = base64.b64encode(original.encode("utf-8")).decode("ascii")
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests/contents/requests/api.py",
        json={"encoding": "base64", "content": encoded},
        status=200,
    )

    fetcher = GitHubRepoFetcher()
    content = fetcher.fetch_file_content("psf", "requests", "requests/api.py")
    assert content == original


@responses.activate
def test_rate_limit_raises_distinct_exception():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests",
        json={"message": "API rate limit exceeded"},
        status=403,
    )

    fetcher = GitHubRepoFetcher()
    with pytest.raises(GitHubRateLimitError):
        fetcher._get_default_branch("psf", "requests")


@responses.activate
def test_not_found_raises_distinct_exception():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/does-not-exist",
        json={"message": "Not Found"},
        status=404,
    )

    fetcher = GitHubRepoFetcher()
    with pytest.raises(GitHubNotFoundError):
        fetcher._get_default_branch("psf", "does-not-exist")


@responses.activate
def test_auth_header_sent_when_token_provided():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests",
        json={"default_branch": "main"},
        status=200,
    )

    fetcher = GitHubRepoFetcher(token="fake-token-123")
    fetcher._get_default_branch("psf", "requests")

    sent_headers = responses.calls[0].request.headers
    assert sent_headers["Authorization"] == "Bearer fake-token-123"
