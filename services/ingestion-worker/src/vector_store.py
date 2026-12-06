"""Writes chunk embeddings to Postgres + pgvector.

Schema and row building are pure so they're testable without a database.
`psycopg2` is imported lazily. Vectors are sent as '[x,y,...]' text cast to
`vector`, so no pgvector client package is needed at runtime.
"""
from __future__ import annotations

from src.embedder import EMBEDDING_DIM
from src.models import ChunkRecord

SCHEMA_SQL = f"""
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS code_chunks (
    chunk_id   TEXT PRIMARY KEY,
    repo       TEXT NOT NULL,
    path       TEXT NOT NULL,
    language   TEXT NOT NULL,
    start_line INTEGER NOT NULL,
    end_line   INTEGER NOT NULL,
    content    TEXT NOT NULL,
    stars      INTEGER NOT NULL DEFAULT 0,
    pushed_at  TIMESTAMPTZ,
    embedding  vector({EMBEDDING_DIM}) NOT NULL
);
-- Tables created by an older version lack the ranking-signal columns;
-- CREATE TABLE IF NOT EXISTS won't add them, so migrate in place (idempotent).
ALTER TABLE code_chunks ADD COLUMN IF NOT EXISTS stars INTEGER NOT NULL DEFAULT 0;
ALTER TABLE code_chunks ADD COLUMN IF NOT EXISTS pushed_at TIMESTAMPTZ;
"""

UPSERT_SQL = """
INSERT INTO code_chunks
    (chunk_id, repo, path, language, start_line, end_line, content, stars, pushed_at, embedding)
VALUES %s
ON CONFLICT (chunk_id) DO UPDATE SET
    content = EXCLUDED.content,
    language = EXCLUDED.language,
    stars = EXCLUDED.stars,
    pushed_at = EXCLUDED.pushed_at,
    embedding = EXCLUDED.embedding
"""

ROW_TEMPLATE = "(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::vector)"


def vector_literal(vec: list[float]) -> str:
    return "[" + ",".join(repr(float(x)) for x in vec) + "]"


def build_upsert_rows(
    records: list[ChunkRecord], embeddings: list[list[float]]
) -> list[tuple]:
    if len(records) != len(embeddings):
        raise ValueError(
            f"records/embeddings length mismatch: {len(records)} vs {len(embeddings)}"
        )
    rows = []
    for r, emb in zip(records, embeddings):
        if len(emb) != EMBEDDING_DIM:
            raise ValueError(f"expected {EMBEDDING_DIM}-dim embedding, got {len(emb)}")
        rows.append(
            (r.chunk_id, r.repo, r.path, r.language, r.start_line, r.end_line,
             r.content, r.stars, r.pushed_at or None, vector_literal(emb))
        )
    return rows


class PgVectorStore:
    def __init__(self, dsn: str):
        import psycopg2  # lazy
        from psycopg2.extras import execute_values  # lazy

        self._conn = psycopg2.connect(dsn)
        self._execute_values = execute_values

    def ensure_schema(self) -> None:
        with self._conn, self._conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)

    def upsert(self, records: list[ChunkRecord], embeddings: list[list[float]]) -> int:
        if not records:
            return 0
        rows = build_upsert_rows(records, embeddings)
        with self._conn, self._conn.cursor() as cur:
            self._execute_values(cur, UPSERT_SQL, rows, template=ROW_TEMPLATE)
        return len(rows)

    def close(self) -> None:
        self._conn.close()
