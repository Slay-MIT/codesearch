"""Orchestrates fetch -> chunk -> embed -> write (OpenSearch + pgvector).

All collaborators are injected, so this module has no heavy imports and the
whole flow is unit-testable with fakes. Concrete wiring lives in `cli.py`.

Failure policy:
  - GitHubRateLimitError aborts the run (retrying other files just burns more
    quota); it propagates to the caller.
  - GitHubNotFoundError on a repo skips that repo; on a single file skips the
    file. Both are counted and logged.
  - Writes are idempotent (deterministic chunk ids), so re-running after a
    partial failure is safe.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Protocol

from src.chunker import chunk_file
from src.config import IngestionConfig, RepoSpec
from src.github_fetcher import GitHubNotFoundError, RepoFile, RepoMetadata
from src.models import ChunkRecord, language_from_path

logger = logging.getLogger(__name__)


class Fetcher(Protocol):
    def get_repo_metadata(self, owner: str, name: str) -> RepoMetadata: ...
    def list_files(self, repo: RepoSpec, config: IngestionConfig) -> list[RepoFile]: ...
    def fetch_file_content(self, owner: str, name: str, path: str) -> str: ...


class EmbedderLike(Protocol):
    def embed(self, texts: list[str]) -> list[list[float]]: ...


class LexicalWriter(Protocol):
    def write(self, records: list[ChunkRecord]) -> int: ...


class VectorWriter(Protocol):
    def upsert(self, records: list[ChunkRecord], embeddings: list[list[float]]) -> int: ...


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
            except GitHubNotFoundError as exc:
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
        files = self._fetcher.list_files(repo, config)
        if max_files is not None:
            files = files[:max_files]
        logger.info("%s: %d files to ingest", repo.full_name, len(files))

        pending: list[ChunkRecord] = []
        for f in files:
            try:
                text = self._fetcher.fetch_file_content(repo.owner, repo.name, f.path)
            except GitHubNotFoundError:
                logger.warning("File vanished, skipping: %s/%s", repo.full_name, f.path)
                stats.files_skipped += 1
                continue

            lang = language_from_path(f.path)
            chunks = chunk_file(text, f.path)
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

    def _flush(self, batch: list[ChunkRecord], stats: IngestionStats) -> None:
        embeddings = self._embedder.embed([r.content for r in batch])
        if len(embeddings) != len(batch):
            raise RuntimeError(
                f"embedder returned {len(embeddings)} vectors for {len(batch)} chunks"
            )
        self._vector.upsert(batch, embeddings)
        self._lexical.write(batch)
        stats.chunks_written += len(batch)
