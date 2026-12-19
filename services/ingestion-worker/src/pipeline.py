"""Orchestrates fetch -> chunk -> embed -> write (OpenSearch + pgvector).

All collaborators are injected, so this module has no heavy imports and the
whole flow is unit-testable with fakes. Concrete wiring lives in `cli.py`.

Failure policy:
  - GitHubRateLimitError aborts the run (every other repo would fail too); it
    propagates to the caller.
  - GitHubNotFoundError (no such repo) and GitHubArchiveError (archive too large
    or unreadable) skip that repo. Both are recorded and logged.
  - Writes are idempotent (deterministic chunk ids), so re-running after a
    partial failure is safe.
"""
from __future__ import annotations

import logging
from collections.abc import Iterator
from dataclasses import dataclass, field
from itertools import islice
from typing import Protocol

from src.chunker import chunk_file
from src.config import IngestionConfig, RepoSpec
from src.github_fetcher import FetchedFile, GitHubArchiveError, GitHubNotFoundError, RepoMetadata
from src.models import ChunkRecord, language_from_path

logger = logging.getLogger(__name__)


class Fetcher(Protocol):
    def get_repo_metadata(self, owner: str, name: str) -> RepoMetadata: ...
    def iter_files(self, repo: RepoSpec, config: IngestionConfig) -> Iterator[FetchedFile]: ...


class EmbedderLike(Protocol):
    def embed_windows(self, texts: list[str]) -> list[list[list[float]]]: ...


class LexicalWriter(Protocol):
    def write(self, records: list[ChunkRecord]) -> int: ...


class VectorWriter(Protocol):
    def upsert(self, records: list[ChunkRecord], window_embeddings: list[list[list[float]]]) -> int: ...


@dataclass
class IngestionStats:
    repos_processed: int = 0
    repos_failed: list[str] = field(default_factory=list)
    files_processed: int = 0
    files_skipped: int = 0
    chunks_written: int = 0


class IngestionPipeline:
    def __init__(
        self,
        fetcher: Fetcher,
        embedder: EmbedderLike,
        lexical_writer: LexicalWriter,
        vector_writer: VectorWriter,
        batch_size: int = 64,
    ):
        if batch_size <= 0:
            raise ValueError("batch_size must be positive")
        self._fetcher = fetcher
        self._embedder = embedder
        self._lexical = lexical_writer
        self._vector = vector_writer
        self._batch_size = batch_size

    def run(
        self,
        config: IngestionConfig,
        only_repos: set[str] | None = None,
        max_files_per_repo: int | None = None,
    ) -> IngestionStats:
        stats = IngestionStats()
        repos = [r for r in config.repos if not only_repos or r.full_name in only_repos]
        for repo in repos:
            try:
                self._ingest_repo(repo, config, stats, max_files_per_repo)
            except (GitHubNotFoundError, GitHubArchiveError) as exc:
                logger.error("Skipping repo %s: %s", repo.full_name, exc)
                stats.repos_failed.append(repo.full_name)
                continue
            stats.repos_processed += 1
        return stats

    def _ingest_repo(
        self,
        repo: RepoSpec,
        config: IngestionConfig,
        stats: IngestionStats,
        max_files: int | None,
    ) -> None:
        meta = self._fetcher.get_repo_metadata(repo.owner, repo.name)
        logger.info("%s: ingesting", repo.full_name)
        files_before = stats.files_processed

        pending: list[ChunkRecord] = []
        for f in islice(self._fetcher.iter_files(repo, config), max_files):
            lang = language_from_path(f.path)
            chunks = chunk_file(f.text, f.path)
            if not chunks:
                stats.files_skipped += 1
                continue
            stats.files_processed += 1
            pending.extend(
                ChunkRecord(
                    repo=repo.full_name,
                    path=f.path,
                    start_line=c.start_line,
                    end_line=c.end_line,
                    content=c.content,
                    language=lang,
                    stars=meta.stars,
                    pushed_at=meta.pushed_at,
                )
                for c in chunks
            )

            while len(pending) >= self._batch_size:
                self._flush(pending[: self._batch_size], stats)
                pending = pending[self._batch_size :]

        if pending:
            self._flush(pending, stats)
        logger.info("%s: %d files ingested", repo.full_name, stats.files_processed - files_before)

    def _flush(self, batch: list[ChunkRecord], stats: IngestionStats) -> None:
        windows = self._embedder.embed_windows([r.content for r in batch])
        if len(windows) != len(batch):
            raise RuntimeError(
                f"embedder returned vectors for {len(windows)} chunks, expected {len(batch)}"
            )
        self._vector.upsert(batch, windows)
        self._lexical.write(batch)
        stats.chunks_written += len(batch)
