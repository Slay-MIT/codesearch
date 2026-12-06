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
    assert "x/y" in capsys.readouterr().err


def _install_fakes(monkeypatch, stats, record):
    """Replace the heavy modules cli imports lazily with fakes."""

    class FakeEmbedder:
        def __init__(self, model):
            record["model"] = model

    class FakeFetcher:
        def __init__(self, token=None):
            record["token"] = token

    class FakeLexical:
        def __init__(self, host):
            record["host"] = host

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
    rc = cli.main(
        ["--config", str(config_file), "--repo", "a/b", "--max-files", "3", "--batch-size", "8"]
    )
    out = capsys.readouterr().out
    assert rc == 0
    assert "5 chunks" in out
    assert record["only"] == {"a/b"}
    assert record["max_files"] == 3
    assert record["batch_size"] == 8
    assert record["token"] == "tok"
    assert record["index_ready"] and record["schema_ready"] and record["closed"]


def test_failed_repos_return_1(config_file, monkeypatch, capsys):
    _install_fakes(monkeypatch, IngestionStats(repos_failed=["a/b"]), {})
    assert cli.main(["--config", str(config_file)]) == 1
    assert "a/b" in capsys.readouterr().err


def test_rate_limit_returns_3_and_closes_connection(config_file, monkeypatch, capsys):
    from src.github_fetcher import GitHubRateLimitError

    record = {}
    _install_fakes(monkeypatch, GitHubRateLimitError("limit"), record)
    assert cli.main(["--config", str(config_file)]) == 3
    assert record["closed"]
    assert "rate limit" in capsys.readouterr().err
