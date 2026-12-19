"""Writes chunks and their window embeddings to Postgres + pgvector.

Schema and row building are pure so they're testable without a database.
`psycopg2` is imported lazily. Vectors are sent as '[x,y,...]' text cast to
`vector`, so no pgvector client package is needed at runtime.

A chunk's text lives in `code_chunks`; its vectors live in `chunk_windows`, one per
window of the chunk that the model can read whole (src/windows.py). Search scores a
chunk by its best window.
"""
from __future__ import annotations

from collections.abc import Iterator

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
    pushed_at  TIMESTAMPTZ
);
-- Tables created by an older version lack the ranking-signal columns;
-- CREATE TABLE IF NOT EXISTS won't add them, so migrate in place (idempotent).
ALTER TABLE code_chunks ADD COLUMN IF NOT EXISTS stars INTEGER NOT NULL DEFAULT 0;
ALTER TABLE code_chunks ADD COLUMN IF NOT EXISTS pushed_at TIMESTAMPTZ;
-- Before chunk_windows, each chunk had one vector here, of its first ~256 tokens only.
-- It is no longer written or read; keep old data (nothing is dropped) but stop requiring it.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = current_schema()
                 AND table_name = 'code_chunks' AND column_name = 'embedding') THEN
        ALTER TABLE code_chunks ALTER COLUMN embedding DROP NOT NULL;
    END IF;
END $$;
CREATE TABLE IF NOT EXISTS chunk_windows (
    chunk_id  TEXT NOT NULL REFERENCES code_chunks (chunk_id) ON DELETE CASCADE,
    window_no SMALLINT NOT NULL,
    embedding vector({EMBEDDING_DIM}) NOT NULL,
    PRIMARY KEY (chunk_id, window_no)
);
"""

UPSERT_SQL = """
INSERT INTO code_chunks
    (chunk_id, repo, path, language, start_line, end_line, content, stars, pushed_at)
VALUES %s
ON CONFLICT (chunk_id) DO UPDATE SET
    content = EXCLUDED.content,
    language = EXCLUDED.language,
    stars = EXCLUDED.stars,
    pushed_at = EXCLUDED.pushed_at
"""

ROW_TEMPLATE = "(%s, %s, %s, %s, %s, %s, %s, %s, %s)"

# A chunk's window count can change when its text does: replace, never merge.
DELETE_WINDOWS_SQL = "DELETE FROM chunk_windows WHERE chunk_id = ANY(%s)"
INSERT_WINDOWS_SQL = "INSERT INTO chunk_windows (chunk_id, window_no, embedding) VALUES %s"
WINDOW_TEMPLATE = "(%s, %s, %s::vector)"

PAGE_SQL = "SELECT chunk_id, content FROM code_chunks WHERE chunk_id > %s ORDER BY chunk_id LIMIT %s"

Vector = list[float]


def vector_literal(vec: list[float]) -> str:
    return "[" + ",".join(repr(float(x)) for x in vec) + "]"


def build_upsert_rows(records: list[ChunkRecord]) -> list[tuple]:
    return [
        (r.chunk_id, r.repo, r.path, r.language, r.start_line, r.end_line,
         r.content, r.stars, r.pushed_at or None)
        for r in records
    ]


def build_window_rows(chunk_ids: list[str], window_embeddings: list[list[Vector]]) -> list[tuple]:
    """(chunk_id, window_no, vector) rows. Every chunk needs at least one window."""
    if len(chunk_ids) != len(window_embeddings):
        raise ValueError(
            f"chunks/window-embeddings length mismatch: {len(chunk_ids)} vs {len(window_embeddings)}"
        )
    rows = []
    for chunk_id, windows in zip(chunk_ids, window_embeddings):
        if not windows:
            raise ValueError(f"chunk {chunk_id} has no window embeddings")
        for n, emb in enumerate(windows):
            if len(emb) != EMBEDDING_DIM:
                raise ValueError(f"expected {EMBEDDING_DIM}-dim embedding, got {len(emb)}")
            rows.append((chunk_id, n, vector_literal(emb)))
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

    def upsert(self, records: list[ChunkRecord], window_embeddings: list[list[Vector]]) -> int:
        """Write chunks and replace their windows, in one transaction."""
        if not records:
            return 0
        rows = build_upsert_rows(records)
        ids = [r.chunk_id for r in records]
        window_rows = build_window_rows(ids, window_embeddings)
        with self._conn, self._conn.cursor() as cur:
            self._execute_values(cur, UPSERT_SQL, rows, template=ROW_TEMPLATE)
            self._replace_windows(cur, ids, window_rows)
        return len(rows)

    def replace_windows(self, chunk_ids: list[str], window_embeddings: list[list[Vector]]) -> int:
        """Re-embedding stored chunks (src/reembed.py): their text is unchanged."""
        if not chunk_ids:
            return 0
        window_rows = build_window_rows(chunk_ids, window_embeddings)
        with self._conn, self._conn.cursor() as cur:
            self._replace_windows(cur, chunk_ids, window_rows)
        return len(window_rows)

    def _replace_windows(self, cur, chunk_ids: list[str], window_rows: list[tuple]) -> None:
        cur.execute(DELETE_WINDOWS_SQL, (chunk_ids,))
        self._execute_values(cur, INSERT_WINDOWS_SQL, window_rows, template=WINDOW_TEMPLATE)

    def iter_chunks(self, page_size: int = 128) -> Iterator[list[tuple[str, str]]]:
        """(chunk_id, content) pages in id order. Keyset pagination, so writing windows
        between pages never shifts what the next page returns."""
        last = ""
        while True:
            with self._conn, self._conn.cursor() as cur:
                cur.execute(PAGE_SQL, (last, page_size))
                page = cur.fetchall()
            if not page:
                return
            yield page
            last = page[-1][0]

    def close(self) -> None:
        self._conn.close()
