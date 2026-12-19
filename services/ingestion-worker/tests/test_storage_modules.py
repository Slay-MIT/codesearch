"""Tests for models, embedder, opensearch_writer and vector_store.

Heavy third-party modules (sentence_transformers, opensearchpy, psycopg2) are
faked in sys.modules, so no torch/network/database is needed.
"""
import sys
import types

import pytest

from src.embedder import EMBEDDING_DIM, Embedder
from src.models import ChunkRecord, language_from_path
from src.opensearch_writer import INDEX_NAME, OpenSearchWriter, build_bulk_actions, index_mapping
from src.vector_store import PgVectorStore, build_upsert_rows, vector_literal


def rec(path="a.py", start=1, end=10, content="x", repo="o/r"):
    return ChunkRecord(repo=repo, path=path, start_line=start, end_line=end, content=content, language="py")


# ---- models ----------------------------------------------------------------

def test_chunk_id_is_deterministic_and_ignores_content():
    assert rec(content="a").chunk_id == rec(content="b").chunk_id


@pytest.mark.parametrize(
    "other", [rec(path="b.py"), rec(start=2), rec(end=11), rec(repo="o/other")]
)
def test_chunk_id_changes_with_location(other):
    assert rec().chunk_id != other.chunk_id


@pytest.mark.parametrize(
    "path,lang", [("src/a.py", "py"), ("README.md", "md"), ("Makefile", ""), ("a.b/c", ""), ("X.TSX", "tsx")]
)
def test_language_from_path(path, lang):
    assert language_from_path(path) == lang


# ---- embedder --------------------------------------------------------------

def test_embedder_uses_lazy_import_and_returns_float_lists(monkeypatch):
    seen = {}

    class FakeST:
        def __init__(self, name):
            seen["name"] = name

        def encode(self, texts, batch_size, show_progress_bar):
            seen["batch_size"] = batch_size
            return [[1, 2], [3, 4]][: len(texts)]

    mod = types.ModuleType("sentence_transformers")
    mod.SentenceTransformer = FakeST
    monkeypatch.setitem(sys.modules, "sentence_transformers", mod)

    e = Embedder("my-model", batch_size=7)
    assert e.embed(["a", "b"]) == [[1.0, 2.0], [3.0, 4.0]]
    assert e.embed([]) == []
    assert seen == {"name": "my-model", "batch_size": 7}


# ---- opensearch_writer -----------------------------------------------------

def test_bulk_actions_use_chunk_id_as_doc_id():
    r = rec()
    (action,) = build_bulk_actions([r])
    assert action["_id"] == r.chunk_id
    assert action["_index"] == INDEX_NAME
    assert action["_source"]["content"] == "x"
    assert action["_source"]["repo"] == "o/r"


def test_bulk_actions_carry_the_names_each_chunk_defines():
    recs = [
        ChunkRecord("o/r", "a.py", 1, 2, "class Retry:\n    def run(self): ...", "py"),
        ChunkRecord("o/r", "README.md", 1, 2, "class Retry:", "md"),
    ]
    actions = build_bulk_actions(recs)
    assert actions[0]["_source"]["defines"] == ["Retry", "run"]
    assert actions[1]["_source"]["defines"] == []


def test_index_mapping_has_text_content_and_keyword_filters():
    m = index_mapping()
    props = m["mappings"]["properties"]
    assert props["content"]["type"] == "text"
    assert props["repo"]["type"] == "keyword"
    # content must use the identifier-splitting analyzers, and they must exist
    analyzers = m["settings"]["analysis"]["analyzer"]
    assert props["content"]["analyzer"] in analyzers
    assert props["content"]["search_analyzer"] in analyzers
    assert props["defines"]["analyzer"] in analyzers
    # ranking signals
    assert props["stars"]["type"] == "integer"
    assert props["pushed_at"]["type"] == "date"


def _fake_opensearchpy(monkeypatch, exists):
    calls = {}

    class FakeIndices:
        def exists(self, index):
            return exists

        def create(self, index, body):
            calls["created"] = (index, body)

        def put_mapping(self, index, body):
            calls["put_mapping"] = (index, body)

    class FakeClient:
        def __init__(self, hosts):
            calls["hosts"] = hosts
            self.indices = FakeIndices()

    def fake_bulk(client, actions, raise_on_error):
        calls["actions"] = actions
        return len(actions), []

    mod = types.ModuleType("opensearchpy")
    mod.OpenSearch = FakeClient
    mod.helpers = types.SimpleNamespace(bulk=fake_bulk)
    monkeypatch.setitem(sys.modules, "opensearchpy", mod)
    return calls


def test_writer_creates_missing_index_and_bulk_writes(monkeypatch):
    calls = _fake_opensearchpy(monkeypatch, exists=False)
    w = OpenSearchWriter("http://h:9200")
    w.ensure_index()
    assert calls["hosts"] == ["http://h:9200"]
    assert calls["created"][0] == INDEX_NAME
    assert w.write([rec(), rec(path="b.py")]) == 2
    assert len(calls["actions"]) == 2
    assert w.write([]) == 0


def test_writer_adds_new_fields_to_existing_index_without_recreating(monkeypatch):
    calls = _fake_opensearchpy(monkeypatch, exists=True)
    OpenSearchWriter("http://h").ensure_index()
    assert "created" not in calls
    _, body = calls["put_mapping"]
    assert {"stars", "pushed_at"} <= set(body["properties"])


# ---- vector_store ----------------------------------------------------------

def test_vector_literal_format():
    assert vector_literal([1, 0.5]) == "[1.0,0.5]"


def test_build_upsert_rows():
    emb = [0.1] * EMBEDDING_DIM
    (row,) = build_upsert_rows([rec()], [emb])
    assert row[0] == rec().chunk_id
    assert row[1:7] == ("o/r", "a.py", "py", 1, 10, "x")
    assert row[7] == 0 and row[8] is None  # no metadata -> 0 stars, NULL pushed_at
    assert row[9].startswith("[0.1,") and row[9].endswith("]")


def test_build_upsert_rows_carries_ranking_signals():
    r = ChunkRecord("o/r", "a.py", 1, 10, "x", "py", stars=42, pushed_at="2026-01-02T03:04:05Z")
    (row,) = build_upsert_rows([r], [[0.0] * EMBEDDING_DIM])
    assert row[7] == 42 and row[8] == "2026-01-02T03:04:05Z"
    assert row[9:] == (vector_literal([0.0] * EMBEDDING_DIM),)


def test_bulk_actions_carry_ranking_signals_and_null_empty_dates():
    with_meta = ChunkRecord("o/r", "a.py", 1, 2, "x", "py", stars=7, pushed_at="2026-01-02T03:04:05Z")
    (a,) = build_bulk_actions([with_meta])
    assert a["_source"]["stars"] == 7
    assert a["_source"]["pushed_at"] == "2026-01-02T03:04:05Z"
    (b,) = build_bulk_actions([rec()])  # "" must become None: OpenSearch rejects "" for a date
    assert b["_source"]["pushed_at"] is None


def test_build_upsert_rows_rejects_length_mismatch_and_wrong_dim():
    with pytest.raises(ValueError, match="mismatch"):
        build_upsert_rows([rec()], [])
    with pytest.raises(ValueError, match="dim"):
        build_upsert_rows([rec()], [[0.1, 0.2]])


def test_pgvector_store_upserts_and_closes(monkeypatch):
    calls = {}

    class FakeCursor:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def execute(self, sql):
            calls["sql"] = sql

    class FakeConn:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def cursor(self):
            return FakeCursor()

        def close(self):
            calls["closed"] = True

    psycopg2 = types.ModuleType("psycopg2")
    psycopg2.connect = lambda dsn: (calls.update(dsn=dsn) or FakeConn())
    extras = types.ModuleType("psycopg2.extras")

    def execute_values(cur, sql, rows, template):
        calls["rows"] = rows
        calls["template"] = template

    extras.execute_values = execute_values
    psycopg2.extras = extras
    monkeypatch.setitem(sys.modules, "psycopg2", psycopg2)
    monkeypatch.setitem(sys.modules, "psycopg2.extras", extras)

    store = PgVectorStore("postgresql://x")
    store.ensure_schema()
    assert "CREATE TABLE IF NOT EXISTS code_chunks" in calls["sql"]
    assert store.upsert([rec()], [[0.0] * EMBEDDING_DIM]) == 1
    assert len(calls["rows"]) == 1 and "::vector" in calls["template"]
    assert store.upsert([], []) == 0
    store.close()
    assert calls["dsn"] == "postgresql://x" and calls["closed"]
