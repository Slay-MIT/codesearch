"""Re-embed the chunks already stored in Postgres, window by window.

    python -m src.reembed        (uses POSTGRES_DSN and EMBEDDING_MODEL; needs .venv-full)

Fills `chunk_windows` for a database ingested before windows existed, or after a change
to the windowing or the model, without GitHub requests or touching OpenSearch. Chunk
text and ids stay exactly the same. Safe to re-run: each chunk's windows are replaced.
"""
from __future__ import annotations

import logging
import sys
from typing import Protocol

from src.config import ServiceConfig

logger = logging.getLogger(__name__)


class WindowEmbedder(Protocol):
    def embed_windows(self, texts: list[str]) -> list[list[list[float]]]: ...


class ChunkStore(Protocol):
    def ensure_schema(self) -> None: ...
    def iter_chunks(self, page_size: int = 128): ...
    def replace_windows(self, chunk_ids: list[str], window_embeddings: list[list[list[float]]]) -> int: ...


def reembed(store: ChunkStore, embedder: WindowEmbedder, page_size: int = 128) -> tuple[int, int]:
    """Returns (chunks, windows) written."""
    store.ensure_schema()  # creates chunk_windows on an older database
    chunks = windows = 0
    for page in store.iter_chunks(page_size):
        ids = [chunk_id for chunk_id, _ in page]
        windows += store.replace_windows(ids, embedder.embed_windows([content for _, content in page]))
        chunks += len(page)
        logger.info("re-embedded %d chunks (%d windows)", chunks, windows)
    return chunks, windows


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    from src.embedder import Embedder  # lazy: torch
    from src.vector_store import PgVectorStore  # lazy: psycopg2

    cfg = ServiceConfig.from_env()
    store = PgVectorStore(cfg.postgres_dsn)
    try:
        chunks, windows = reembed(store, Embedder(cfg.embedding_model))
    finally:
        store.close()
    print(f"re-embedded {chunks} chunks as {windows} windows")
    return 0


if __name__ == "__main__":
    sys.exit(main())
