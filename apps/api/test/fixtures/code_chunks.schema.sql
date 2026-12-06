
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
    embedding  vector(384) NOT NULL
);
-- Tables created by an older version lack the ranking-signal columns;
-- CREATE TABLE IF NOT EXISTS won't add them, so migrate in place (idempotent).
ALTER TABLE code_chunks ADD COLUMN IF NOT EXISTS stars INTEGER NOT NULL DEFAULT 0;
ALTER TABLE code_chunks ADD COLUMN IF NOT EXISTS pushed_at TIMESTAMPTZ;
