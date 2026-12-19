"""Integration tests against REAL OpenSearch + Postgres/pgvector.

Skipped unless RUN_INTEGRATION=1 (needs `docker compose up` locally, or the
service containers in CI's integration-tests job, plus
requirements-integration.txt). The embedder is faked so torch isn't needed:
these tests verify the storage layer and pipeline wiring, not the model.

Each test uses a unique repo name / index name and cleans up after itself,
so running against your local dev databases is safe.
"""
import hashlib
import os
import uuid

import pytest

from src.config import IngestionConfig, RepoSpec, ServiceConfig
from src.embedder import EMBEDDING_DIM
from src.github_fetcher import FetchedFile, RepoMetadata
from src.models import ChunkRecord
from src.pipeline import IngestionPipeline

pytestmark = pytest.mark.skipif(
    os.getenv("RUN_INTEGRATION") != "1", reason="set RUN_INTEGRATION=1 to run against live services"
)


def fake_vector(text: str) -> list[float]:
    """Deterministic pseudo-embedding: same text -> same vector."""
    digest = hashlib.sha256(text.encode()).digest()
    return [digest[i % len(digest)] / 255.0 for i in range(EMBEDDING_DIM)]


class FakeEmbedder:
    def embed_windows(self, texts):
        return [[fake_vector(line) for line in t.split("\n")] for t in texts]  # a window per line


@pytest.fixture
def svc():
    return ServiceConfig.from_env()


@pytest.fixture
def repo_name():
    return f"it-test/{uuid.uuid4().hex[:8]}"


@pytest.fixture
def os_writer(svc):
    from src.opensearch_writer import OpenSearchWriter

    index = f"code_chunks_it_{uuid.uuid4().hex[:8]}"
    w = OpenSearchWriter(svc.opensearch_host, index=index)
    w.ensure_index()
    yield w
    w._client.indices.delete(index=index, ignore_unavailable=True)


@pytest.fixture
def pg_store(svc, repo_name):
    from src.vector_store import PgVectorStore

    s = PgVectorStore(svc.postgres_dsn)
    s.ensure_schema()
    yield s
    with s._conn, s._conn.cursor() as cur:
        cur.execute("DELETE FROM code_chunks WHERE repo = %s", (repo_name,))
    s.close()


def records(repo):
    return [
        ChunkRecord(repo, "src/retry.py", 1, 20, "def retry_with_backoff(fn): ...", "py"),
        ChunkRecord(repo, "README.md", 1, 5, "# Caching\n\nRedis is used as a cache", "md"),
    ]


def pg_rows(store, repo):
    with store._conn, store._conn.cursor() as cur:
        cur.execute("SELECT chunk_id, path FROM code_chunks WHERE repo = %s ORDER BY path", (repo,))
        return cur.fetchall()


def test_pgvector_schema_is_idempotent(pg_store):
    pg_store.ensure_schema()  # second call must not fail


def test_pgvector_upsert_is_idempotent_and_searchable(pg_store, repo_name):
    recs = records(repo_name)
    embs = FakeEmbedder().embed_windows([r.content for r in recs])
    pg_store.upsert(recs, embs)
    pg_store.upsert(recs, embs)  # re-ingest: must update, not duplicate

    rows = pg_rows(pg_store, repo_name)
    assert len(rows) == 2
    assert {r[0] for r in rows} == {r.chunk_id for r in recs}
    assert window_counts(pg_store, repo_name) == {"README.md": 3, "src/retry.py": 1}

    # Nearest neighbour of a chunk's own vector is that chunk (cosine distance 0).
    from src.vector_store import vector_literal

    with pg_store._conn, pg_store._conn.cursor() as cur:
        cur.execute(
            "SELECT c.path FROM chunk_windows w JOIN code_chunks c USING (chunk_id) "
            "WHERE c.repo = %s ORDER BY w.embedding <=> %s::vector LIMIT 1",
            (repo_name, vector_literal(embs[0][0])),
        )
        assert cur.fetchone()[0] == "src/retry.py"


def window_counts(store, repo):
    with store._conn, store._conn.cursor() as cur:
        cur.execute(
            "SELECT c.path, count(*) FROM chunk_windows w JOIN code_chunks c USING (chunk_id) "
            "WHERE c.repo = %s GROUP BY c.path",
            (repo,),
        )
        return dict(cur.fetchall())


def test_pgvector_replaces_a_chunks_windows_when_it_is_rewritten(pg_store, repo_name):
    r = ChunkRecord(repo_name, "a.py", 1, 3, "x", "py")
    pg_store.upsert([r], [[fake_vector("1"), fake_vector("2"), fake_vector("3")]])
    pg_store.upsert([r], [[fake_vector("1")]])  # text changed: now one window
    assert window_counts(pg_store, repo_name) == {"a.py": 1}


def test_reembed_rewrites_the_windows_of_every_stored_chunk(svc):
    """In a throwaway schema: reembed walks EVERY chunk, so never let it see the dev data."""
    from src.reembed import reembed
    from src.vector_store import PgVectorStore

    schema = f"it_reembed_{uuid.uuid4().hex[:8]}"
    store = PgVectorStore(svc.postgres_dsn)
    try:
        with store._conn, store._conn.cursor() as cur:
            cur.execute(f"CREATE SCHEMA {schema}")
            cur.execute(f"SET search_path TO {schema}, public")  # session-wide: `vector` is in public
        store.ensure_schema()
        recs = records("o/r")
        store.upsert(recs, [[fake_vector("old")] for _ in recs])
        assert reembed(store, FakeEmbedder(), page_size=1) == (2, 4)
        assert window_counts(store, "o/r") == {"README.md": 3, "src/retry.py": 1}
    finally:
        with store._conn, store._conn.cursor() as cur:
            cur.execute(f"DROP SCHEMA {schema} CASCADE")
        store.close()


def test_opensearch_write_is_idempotent_and_bm25_searchable(os_writer, repo_name):
    recs = records(repo_name)
    assert os_writer.write(recs) == 2
    assert os_writer.write(recs) == 2  # same _ids -> overwrite
    client = os_writer._client
    client.indices.refresh(index=os_writer._index)

    assert client.count(index=os_writer._index)["count"] == 2
    hits = client.search(
        index=os_writer._index, body={"query": {"match": {"content": "backoff retry"}}}
    )["hits"]["hits"]
    assert hits[0]["_source"]["path"] == "src/retry.py"


@pytest.mark.parametrize(
    "query,expected_path",
    [
        ("backoff retry", "src/retry.py"),        # snake_case parts
        ("rate limiter", "src/limits.ts"),        # camelCase parts
        ("RateLimiter", "src/limits.ts"),         # exact identifier still works
        ("retry_with_backoff", "src/retry.py"),
    ],
)
def test_code_analyzer_splits_identifiers(os_writer, repo_name, query, expected_path):
    recs = [
        ChunkRecord(repo_name, "src/retry.py", 1, 3, "def retry_with_backoff(fn): pass", "py"),
        ChunkRecord(repo_name, "src/limits.ts", 1, 3, "export class RateLimiter {}", "ts"),
    ]
    os_writer.write(recs)
    os_writer._client.indices.refresh(index=os_writer._index)
    hits = os_writer._client.search(
        index=os_writer._index, body={"query": {"match": {"content": query}}}
    )["hits"]["hits"]
    assert hits, f"no hits for {query!r}"
    assert hits[0]["_source"]["path"] == expected_path


def _tokens(writer, text):
    resp = writer._client.indices.analyze(
        index=writer._index, body={"analyzer": "code_index", "text": text}
    )
    return [t["token"] for t in resp["tokens"]]


def test_code_analyzer_keeps_whole_identifiers_next_to_punctuation(os_writer):
    # The bug this guards: a whitespace tokenizer indexed `merge_contextvars(logger,`
    # as one junk token plus its parts, so the whole name only existed in prose.
    assert _tokens(os_writer, "def merge_contextvars(logger, method_name):") == [
        "def", "merge_contextvars", "merge", "contextvars", "logger", "method_name", "method", "name",
    ]
    assert "clearqueue" in _tokens(os_writer, "generator.clearQueue = () => {")


def test_reindex_copies_every_chunk_into_a_new_index(os_writer, repo_name):
    from src.reindex import reindex

    os_writer.write(records(repo_name))
    os_writer._client.indices.refresh(index=os_writer._index)
    dest = f"{os_writer._index}_copy"
    try:
        assert reindex(os_writer._client, os_writer._index, dest) == 2
        hits = os_writer._client.search(
            index=dest, body={"query": {"match": {"content": "backoff"}}}
        )["hits"]["hits"]
        assert hits and hits[0]["_source"]["repo"] == repo_name
        # the derived field is searchable, case-insensitively, and only as a whole name
        defines = lambda q: os_writer._client.search(  # noqa: E731
            index=dest, body={"query": {"match": {"defines": q}}}
        )["hits"]["hits"]
        assert [h["_source"]["path"] for h in defines("Retry_With_Backoff")] == ["src/retry.py"]
        assert defines("backoff") == []
    finally:
        os_writer._client.indices.delete(index=dest, ignore_unavailable=True)


def test_pgvector_stores_and_refreshes_ranking_signals(pg_store, repo_name):
    r = ChunkRecord(repo_name, "a.py", 1, 5, "x = 1", "py", stars=100, pushed_at="2026-11-30T10:00:00Z")
    emb = [[fake_vector("x = 1")]]
    pg_store.upsert([r], emb)
    with pg_store._conn, pg_store._conn.cursor() as cur:
        cur.execute("SELECT stars, pushed_at FROM code_chunks WHERE chunk_id=%s", (r.chunk_id,))
        stars, pushed = cur.fetchone()
    assert stars == 100 and pushed.year == 2026 and pushed.month == 11

    # Re-ingesting later refreshes the signals in place (same chunk_id).
    newer = ChunkRecord(repo_name, "a.py", 1, 5, "x = 1", "py", stars=250, pushed_at="2026-12-05T00:00:00Z")
    pg_store.upsert([newer], emb)
    with pg_store._conn, pg_store._conn.cursor() as cur:
        cur.execute("SELECT stars, pushed_at FROM code_chunks WHERE repo=%s", (repo_name,))
        rows = cur.fetchall()
    assert len(rows) == 1 and rows[0][0] == 250 and rows[0][1].day == 5


def test_pgvector_schema_migrates_a_legacy_table_in_place(svc):
    """A table created before stars/pushed_at existed must gain them without data loss."""
    import psycopg2

    from src.vector_store import SCHEMA_SQL

    schema = f"it_legacy_{uuid.uuid4().hex[:8]}"
    conn = psycopg2.connect(svc.postgres_dsn)
    try:
        with conn, conn.cursor() as cur:
            cur.execute(f"CREATE SCHEMA {schema}")
            cur.execute(f"SET search_path TO {schema}, public")  # `vector` type lives in public
            cur.execute(
                f"CREATE TABLE code_chunks (chunk_id TEXT PRIMARY KEY, repo TEXT NOT NULL, "
                f"path TEXT NOT NULL, language TEXT NOT NULL, start_line INTEGER NOT NULL, "
                f"end_line INTEGER NOT NULL, content TEXT NOT NULL, embedding vector({EMBEDDING_DIM}) NOT NULL)"
            )
            cur.execute(
                "INSERT INTO code_chunks VALUES ('legacy','o/r','a.py','py',1,2,'old',%s::vector)",
                ("[" + ",".join(["0"] * EMBEDDING_DIM) + "]",),
            )
            cur.execute(SCHEMA_SQL)
            cur.execute(SCHEMA_SQL)  # idempotent
            cur.execute("SELECT stars, pushed_at, content FROM code_chunks")
            assert cur.fetchall() == [(0, None, "old")]  # old row kept, new cols defaulted
            # the old per-chunk vector column is kept but no longer required
            cur.execute("INSERT INTO code_chunks (chunk_id, repo, path, language, start_line, end_line, "
                        "content) VALUES ('new', 'o/r', 'b.py', 'py', 1, 2, 'new')")
            cur.execute("SELECT count(*) FROM chunk_windows")
            assert cur.fetchone() == (0,)
    finally:
        with conn, conn.cursor() as cur:
            cur.execute(f"DROP SCHEMA {schema} CASCADE")
        conn.close()


def test_opensearch_adds_ranking_fields_to_a_legacy_index_and_they_are_queryable(svc, repo_name):
    from src.opensearch_writer import OpenSearchWriter, index_mapping

    index = f"code_chunks_it_legacy_{uuid.uuid4().hex[:8]}"
    w = OpenSearchWriter(svc.opensearch_host, index=index)
    try:
        legacy = index_mapping()  # same analyzers, but without the new fields
        for field in ("stars", "pushed_at"):
            del legacy["mappings"]["properties"][field]
        w._client.indices.create(index=index, body=legacy)

        w.ensure_index()  # must put_mapping, not fail, not recreate
        w.write([
            ChunkRecord(repo_name, "a.py", 1, 2, "popular recent code", "py", stars=900, pushed_at="2026-12-01T00:00:00Z"),
            ChunkRecord(repo_name, "b.py", 1, 2, "popular recent code", "py", stars=5, pushed_at="2020-01-01T00:00:00Z"),
            ChunkRecord(repo_name, "c.py", 1, 2, "popular recent code", "py"),  # unknown metadata
        ])
        w._client.indices.refresh(index=index)
        q = {"query": {"bool": {"filter": [{"range": {"stars": {"gte": 100}}}, {"range": {"pushed_at": {"gte": "2026-01-01"}}}]}}}
        hits = w._client.search(index=index, body=q)["hits"]["hits"]
        assert [h["_source"]["path"] for h in hits] == ["a.py"]
        assert w._client.count(index=index)["count"] == 3  # the no-metadata chunk still indexes
    finally:
        w._client.indices.delete(index=index, ignore_unavailable=True)


def test_full_pipeline_writes_to_both_live_stores(os_writer, pg_store, repo_name):
    owner, name = repo_name.split("/")

    class FakeFetcher:
        def get_repo_metadata(self, owner, name):
            return RepoMetadata(stars=321, pushed_at="2026-12-01T12:00:00Z")

        def iter_files(self, repo, config):
            for path in ("a.py", "docs/guide.md"):
                yield FetchedFile(path, "\n".join(f"line {i} of {path}" for i in range(80)))

    config = IngestionConfig(
        repos=[RepoSpec(owner, name)],
        include_extensions={".py", ".md"},
        exclude_path_fragments=[],
        max_file_size_bytes=10_000,
    )
    stats = IngestionPipeline(FakeFetcher(), FakeEmbedder(), os_writer, pg_store, batch_size=2).run(config)

    os_writer._client.indices.refresh(index=os_writer._index)
    assert stats.chunks_written > 0
    assert len(pg_rows(pg_store, repo_name)) == stats.chunks_written
    assert os_writer._client.count(index=os_writer._index)["count"] == stats.chunks_written
    # the repo's signals reached both stores on every chunk
    with pg_store._conn, pg_store._conn.cursor() as cur:
        cur.execute("SELECT DISTINCT stars FROM code_chunks WHERE repo=%s", (repo_name,))
        assert cur.fetchall() == [(321,)]
    assert os_writer._client.count(
        index=os_writer._index, body={"query": {"term": {"stars": 321}}}
    )["count"] == stats.chunks_written
