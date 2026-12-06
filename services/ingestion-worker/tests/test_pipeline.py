import pytest

from src.config import IngestionConfig, RepoSpec
from src.github_fetcher import GitHubNotFoundError, GitHubRateLimitError, RepoFile, RepoMetadata
from src.pipeline import IngestionPipeline


class FakeFetcher:
    def __init__(self, files_by_repo, contents, list_errors=None, fetch_errors=None, metadata=None):
        self.files_by_repo = files_by_repo
        self.contents = contents
        self.list_errors = list_errors or {}
        self.fetch_errors = fetch_errors or {}
        self.metadata = metadata or {}

    def get_repo_metadata(self, owner, name):
        full = f"{owner}/{name}"
        if full in self.list_errors:  # a missing repo 404s here first, as in real GitHub
            raise self.list_errors[full]
        return self.metadata.get(full, RepoMetadata())

    def list_files(self, repo, config):
        if repo.full_name in self.list_errors:
            raise self.list_errors[repo.full_name]
        return [RepoFile(p, 1) for p in self.files_by_repo[repo.full_name]]

    def fetch_file_content(self, owner, name, path):
        key = f"{owner}/{name}/{path}"
        if key in self.fetch_errors:
            raise self.fetch_errors[key]
        return self.contents[key]


class FakeEmbedder:
    def __init__(self):
        self.calls = []

    def embed(self, texts):
        self.calls.append(list(texts))
        return [[0.0, 1.0] for _ in texts]


class FakeLexical:
    def __init__(self):
        self.batches = []

    def write(self, records):
        self.batches.append(list(records))
        return len(records)


class FakeVector:
    def __init__(self):
        self.batches = []

    def upsert(self, records, embeddings):
        assert len(records) == len(embeddings)
        self.batches.append((list(records), list(embeddings)))
        return len(records)


def make_config(*names):
    return IngestionConfig(
        repos=[RepoSpec(owner=n.split("/")[0], name=n.split("/")[1]) for n in names],
        include_extensions={".py", ".md"},
        exclude_path_fragments=[],
        max_file_size_bytes=1000,
    )


def build(fetcher, batch_size=64):
    emb, lex, vec = FakeEmbedder(), FakeLexical(), FakeVector()
    return IngestionPipeline(fetcher, emb, lex, vec, batch_size=batch_size), emb, lex, vec


def test_happy_path_writes_same_records_to_both_stores():
    fetcher = FakeFetcher(
        {"a/b": ["x.py", "README.md"]},
        {"a/b/x.py": "print(1)\nprint(2)", "a/b/README.md": "# Title\n\nHello"},
    )
    pipe, emb, lex, vec = build(fetcher)
    stats = pipe.run(make_config("a/b"))

    assert stats.repos_processed == 1
    assert stats.files_processed == 2
    assert stats.chunks_written == 2
    lex_records = [r for b in lex.batches for r in b]
    vec_records = [r for b, _ in vec.batches for r in b]
    assert lex_records == vec_records
    assert {r.path for r in lex_records} == {"x.py", "README.md"}
    assert {r.language for r in lex_records} == {"py", "md"}
    assert all(r.repo == "a/b" for r in lex_records)


def test_repo_metadata_is_stamped_on_every_record():
    fetcher = FakeFetcher(
        {"a/b": ["x.py", "y.py"], "c/d": ["z.py"]},
        {"a/b/x.py": "x = 1", "a/b/y.py": "y = 2", "c/d/z.py": "z = 3"},
        metadata={"a/b": RepoMetadata(stars=1234, pushed_at="2026-11-30T10:00:00Z")},
    )
    pipe, emb, lex, vec = build(fetcher)
    pipe.run(make_config("a/b", "c/d"))

    by_repo = {}
    for batch in lex.batches:
        for r in batch:
            by_repo.setdefault(r.repo, set()).add((r.stars, r.pushed_at))
    assert by_repo["a/b"] == {(1234, "2026-11-30T10:00:00Z")}
    assert by_repo["c/d"] == {(0, "")}  # unknown metadata degrades to defaults, not an error


def test_batches_are_split_at_batch_size():
    text = "\n".join(f"line{i}" for i in range(200))  # several overlapping chunks
    fetcher = FakeFetcher({"a/b": ["big.py"]}, {"a/b/big.py": text})
    pipe, emb, lex, vec = build(fetcher, batch_size=2)
    stats = pipe.run(make_config("a/b"))

    assert stats.chunks_written > 2
    assert all(len(b) <= 2 for b in lex.batches)
    assert sum(len(b) for b in lex.batches) == stats.chunks_written
    assert [len(c) for c in emb.calls] == [len(b) for b in lex.batches]


def test_empty_files_are_skipped_not_written():
    fetcher = FakeFetcher({"a/b": ["empty.py"]}, {"a/b/empty.py": ""})
    pipe, emb, lex, vec = build(fetcher)
    stats = pipe.run(make_config("a/b"))
    assert stats.files_skipped == 1
    assert stats.chunks_written == 0
    assert lex.batches == [] and vec.batches == [] and emb.calls == []


def test_missing_file_is_skipped_and_run_continues():
    fetcher = FakeFetcher(
        {"a/b": ["gone.py", "ok.py"]},
        {"a/b/ok.py": "x = 1"},
        fetch_errors={"a/b/gone.py": GitHubNotFoundError("404")},
    )
    pipe, *_ = build(fetcher)
    stats = pipe.run(make_config("a/b"))
    assert stats.files_skipped == 1
    assert stats.files_processed == 1
    assert stats.chunks_written == 1


def test_missing_repo_is_recorded_and_other_repos_still_run():
    fetcher = FakeFetcher(
        {"c/d": ["ok.py"]},
        {"c/d/ok.py": "x = 1"},
        list_errors={"a/b": GitHubNotFoundError("404")},
    )
    pipe, *_ = build(fetcher)
    stats = pipe.run(make_config("a/b", "c/d"))
    assert stats.repos_failed == ["a/b"]
    assert stats.repos_processed == 1
    assert stats.chunks_written == 1


def test_rate_limit_aborts_the_run():
    fetcher = FakeFetcher(
        {"a/b": ["x.py"]},
        {},
        fetch_errors={"a/b/x.py": GitHubRateLimitError("slow down")},
    )
    pipe, *_ = build(fetcher)
    with pytest.raises(GitHubRateLimitError):
        pipe.run(make_config("a/b"))


def test_only_repos_filter_and_max_files():
    fetcher = FakeFetcher(
        {"a/b": ["1.py", "2.py", "3.py"], "c/d": ["z.py"]},
        {"a/b/1.py": "a", "a/b/2.py": "b", "a/b/3.py": "c", "c/d/z.py": "z"},
    )
    pipe, *_ = build(fetcher)
    stats = pipe.run(make_config("a/b", "c/d"), only_repos={"a/b"}, max_files_per_repo=2)
    assert stats.repos_processed == 1
    assert stats.files_processed == 2


def test_embedder_length_mismatch_raises():
    class BadEmbedder:
        def embed(self, texts):
            return []

    fetcher = FakeFetcher({"a/b": ["x.py"]}, {"a/b/x.py": "x = 1"})
    pipe = IngestionPipeline(fetcher, BadEmbedder(), FakeLexical(), FakeVector())
    with pytest.raises(RuntimeError, match="vectors"):
        pipe.run(make_config("a/b"))


def test_invalid_batch_size_raises():
    with pytest.raises(ValueError):
        IngestionPipeline(None, None, None, None, batch_size=0)
