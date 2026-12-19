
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
    embedding vector(384) NOT NULL,
    PRIMARY KEY (chunk_id, window_no)
);
