"""Shared record type passed between pipeline stages and both writers."""
from __future__ import annotations

import hashlib
from dataclasses import dataclass


@dataclass(frozen=True)
class ChunkRecord:
    repo: str  # "owner/name"
    path: str
    start_line: int
    end_line: int
    content: str
    language: str = ""
    # Repo-level ranking signals (same for every chunk of a repo). Not part of
    # chunk_id: re-ingesting later refreshes them in place.
    stars: int = 0
    pushed_at: str = ""  # ISO 8601 UTC, "" if unknown

    @property
    def chunk_id(self) -> str:
        """Deterministic id: hash of repo + path + line range (NOT content).

        Re-ingesting the same file overwrites the same ids, so ingestion is
        idempotent. Changing this requires updating both writers.
        """
        key = f"{self.repo}:{self.path}:{self.start_line}-{self.end_line}"
        return hashlib.sha256(key.encode("utf-8")).hexdigest()[:32]


def language_from_path(path: str) -> str:
    """Language tag from the file extension (e.g. 'src/a.py' -> 'py')."""
    name = path.rsplit("/", 1)[-1]
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""
