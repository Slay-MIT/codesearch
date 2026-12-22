import sys
import types

import pytest

from src import cli
from src.pipeline import IngestionStats

VALID_YAML = """
repos:
  - owner: a
    name: b
include_extensions: [.py]
"""


@pytest.fixture
def config_file(tmp_path):
    p = tmp_path / "repos.yaml"
    p.write_text(VALID_YAML, encoding="utf-8")
    return p


def test_missing_config_returns_2(tmp_path, capsys):
    assert cli.main(["--config", str(tmp_path / "nope.yaml")]) == 2
    assert "not found" in capsys.readouterr().err


def test_malformed_config_returns_2(tmp_path, capsys):
    p = tmp_path / "bad.yaml"
    p.write_text("foo: bar", encoding="utf-8")
    assert cli.main(["--config", str(p)]) == 2
    assert "repos" in capsys.readouterr().err


def test_unknown_repo_returns_2(config_file, capsys):
    assert cli.main(["--config", str(config_file), "--repo", "x/y"]) == 2
    err = capsys.readouterr().err
    assert "x/y" in err
    assert "repos.yaml" in err  # tells the user where to add it


def _install_fakes(monkeypatch, stats, record):
    """Replace the heavy modules cli imports lazily with fakes."""

    class FakeEmbedder:
        def __init__(self, model):
            record["model"] = model

    class FakeFetcher:
        def __init__(self, token=None):
            record["token"] = token

    class FakeLexical:
        def __init__(self, host, index):
            record["host"] = host
            record["index"] = index

        def ensure_index(self):
            record["index_ready"] = True

    class FakeVector:
        def __init__(self, dsn):
            record["dsn"] = dsn

        def ensure_schema(self):
            record["schema_ready"] = True

        def close(self):
            record["closed"] = True

    class FakePipeline:
        def __init__(self, **kwargs):
            record["batch_size"] = kwargs["batch_size"]

        def run(self, config, only_repos=None, max_files_per_repo=None):
            record["only"] = only_repos
            record["max_files"] = max_files_per_repo
            if isinstance(stats, Exception):
                raise stats
            return stats

    for modname, attr, cls in [
        ("src.embedder", "Embedder", FakeEmbedder),
        ("src.github_fetcher", "GitHubRepoFetcher", FakeFetcher),
        ("src.opensearch_writer", "OpenSearchWriter", FakeLexical),
        ("src.vector_store", "PgVectorStore", FakeVector),
        ("src.pipeline", "IngestionPipeline", FakePipeline),
    ]:
        # Patch the attribute on the real module (importing it is cheap: heavy
        # deps are lazy inside the classes).
        monkeypatch.setattr(f"{modname}.{attr}", cls)


def test_happy_path_wires_services_and_returns_0(config_file, monkeypatch, capsys):
    record = {}
    _install_fakes(monkeypatch, IngestionStats(repos_processed=1, files_processed=2, chunks_written=5), record)
    monkeypatch.setenv("GITHUB_TOKEN", "tok")
    monkeypatch.setenv("OPENSEARCH_INDEX", "other_index")
    rc = cli.main(
        ["--config", str(config_file), "--repo", "a/b", "--max-files", "3", "--batch-size", "8"]
    )
    out = capsys.readouterr().out
    assert rc == 0
    assert "5 chunks" in out
    assert record["only"] == {"a/b"}
    assert record["max_files"] == 3
    assert record["batch_size"] == 8
    assert record["index"] == "other_index"
    assert record["token"] == "tok"
    assert record["index_ready"] and record["schema_ready"] and record["closed"]


def test_failed_repos_return_1(config_file, monkeypatch, capsys):
    _install_fakes(monkeypatch, IngestionStats(repos_failed=["a/b"]), {})
    assert cli.main(["--config", str(config_file)]) == 1
    assert "a/b" in capsys.readouterr().err


def _install_dry_run_fakes(monkeypatch, plan, quota, record):
    """--dry-run must need only the fetcher: any store/embedder construction fails the test."""
    from src.github_fetcher import RateLimit  # noqa: F401  (documenting the quota type)

    class FakeFetcher:
        def __init__(self, token=None):
            record["token"] = token

        def get_rate_limit(self):
            return quota

    def boom(*args, **kwargs):
        raise AssertionError("--dry-run must not construct stores or the embedder")

    monkeypatch.setattr("src.github_fetcher.GitHubRepoFetcher", FakeFetcher)
    monkeypatch.setattr("src.plan.plan_ingestion", lambda fetcher, config, **kw: plan)
    for modname, attr in [
        ("src.embedder", "Embedder"),
        ("src.opensearch_writer", "OpenSearchWriter"),
        ("src.vector_store", "PgVectorStore"),
        ("src.pipeline", "IngestionPipeline"),
    ]:
        monkeypatch.setattr(f"{modname}.{attr}", boom)


def test_dry_run_prints_report_and_returns_0_when_quota_suffices(config_file, monkeypatch, capsys):
    from src.github_fetcher import RateLimit
    from src.plan import IngestionPlan, RepoPlan

    plan = IngestionPlan(repos=[RepoPlan("a/b", 5, "2026-12-01T00:00:00Z", 10, 3)])
    record = {}
    _install_dry_run_fakes(monkeypatch, plan, RateLimit(5000, 4000, 0), record)
    monkeypatch.setenv("GITHUB_TOKEN", "tok")

    assert cli.main(["--config", str(config_file), "--dry-run"]) == 0
    out = capsys.readouterr().out
    assert "a/b" in out and "verdict: OK" in out
    assert record["token"] == "tok"


def test_dry_run_returns_3_when_quota_is_too_small(config_file, monkeypatch, capsys):
    from src.github_fetcher import RateLimit
    from src.plan import IngestionPlan, RepoPlan

    plan = IngestionPlan(repos=[RepoPlan("a/b", 5, "2026-12-01T00:00:00Z", 100, 30)])
    _install_dry_run_fakes(monkeypatch, plan, RateLimit(60, 1, 0), {})

    assert cli.main(["--config", str(config_file), "--dry-run"]) == 3
    assert "NOT ENOUGH" in capsys.readouterr().out


def test_dry_run_returns_1_when_a_repo_is_not_found(config_file, monkeypatch, capsys):
    from src.github_fetcher import RateLimit
    from src.plan import IngestionPlan

    _install_dry_run_fakes(monkeypatch, IngestionPlan(failed=["a/b"]), RateLimit(5000, 5000, 0), {})
    assert cli.main(["--config", str(config_file), "--dry-run"]) == 1
    assert "a/b" in capsys.readouterr().out


def test_rate_limit_returns_3_and_closes_connection(config_file, monkeypatch, capsys):
    from src.github_fetcher import GitHubRateLimitError

    record = {}
    _install_fakes(monkeypatch, GitHubRateLimitError("limit"), record)
    assert cli.main(["--config", str(config_file)]) == 3
    assert record["closed"]
    assert "rate limit" in capsys.readouterr().err
