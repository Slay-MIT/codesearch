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
from src.github_fetcher import RepoFile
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
    def embed(self, texts):
        return [fake_vector(t) for t in texts]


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
    embs = FakeEmbedder().embed([r.content for r in recs])
    pg_store.upsert(recs, embs)
    pg_store.upsert(recs, embs)  # re-ingest: must update, not duplicate

    rows = pg_rows(pg_store, repo_name)
    assert len(rows) == 2
    assert {r[0] for r in rows} == {r.chunk_id for r in recs}

    # Nearest neighbour of a chunk's own vector is that chunk (cosine distance 0).
    from src.vector_store import vector_literal

    with pg_store._conn, pg_store._conn.cursor() as cur:
        cur.execute(
            "SELECT path FROM code_chunks WHERE repo = %s "
            "ORDER BY embedding <=> %s::vector LIMIT 1",
            (repo_name, vector_literal(embs[0])),
        )
        assert cur.fetchone()[0] == "src/retry.py"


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


def test_full_pipeline_writes_to_both_live_stores(os_writer, pg_store, repo_name):
    owner, name = repo_name.split("/")

    class FakeFetcher:
        def list_files(self, repo, config):
            return [RepoFile("a.py", 10), RepoFile("docs/guide.md", 10)]

        def fetch_file_content(self, owner, name, path):
            return "\n".join(f"line {i} of {path}" for i in range(80))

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
