"""Configuration loading for the ingestion worker.

Two sources of config, kept deliberately separate:
  - repos.yaml: *what* to index (repo list, file filters) — versioned, reviewable.
  - environment variables: *where* to write (service hosts/creds) — not versioned.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

import yaml
from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class RepoSpec:
    owner: str
    name: str
    languages: list[str] = field(default_factory=list)

    @property
    def full_name(self) -> str:
        return f"{self.owner}/{self.name}"


@dataclass(frozen=True)
class IngestionConfig:
    repos: list[RepoSpec]
    include_extensions: set[str]
    exclude_path_fragments: list[str]
    max_file_size_bytes: int


def load_ingestion_config(path: str | Path) -> IngestionConfig:
    """Load and validate repos.yaml. Raises ValueError on malformed config
    rather than failing deep inside the pipeline with a confusing KeyError.
    """
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"Config file not found: {path}")

    with path.open("r", encoding="utf-8") as f:
        raw = yaml.safe_load(f)

    if not raw or "repos" not in raw:
        raise ValueError(f"Config at {path} is missing a top-level 'repos' key")

    repos = []
    for entry in raw["repos"]:
        if "owner" not in entry or "name" not in entry:
            raise ValueError(f"Repo entry missing owner/name: {entry}")
        repos.append(
            RepoSpec(
                owner=entry["owner"],
                name=entry["name"],
                languages=entry.get("languages", []),
            )
        )

    include_extensions = set(raw.get("include_extensions", []))
    if not include_extensions:
        raise ValueError("Config must specify at least one include_extensions entry")

    return IngestionConfig(
        repos=repos,
        include_extensions=include_extensions,
        exclude_path_fragments=raw.get("exclude_path_fragments", []),
        max_file_size_bytes=raw.get("max_file_size_bytes", 200_000),
    )


@dataclass(frozen=True)
class ServiceConfig:
    """Where to write — sourced from environment, with safe local-dev defaults."""

    github_token: str | None
    opensearch_host: str
    opensearch_index: str
    postgres_dsn: str
    embedding_model: str

    @classmethod
    def from_env(cls) -> "ServiceConfig":
        return cls(
            github_token=os.getenv("GITHUB_TOKEN"),
            opensearch_host=os.getenv("OPENSEARCH_HOST", "http://localhost:9200"),
            # Same variable and default as the api, so both can be pointed at another corpus.
            opensearch_index=os.getenv("OPENSEARCH_INDEX", "code_chunks"),
            postgres_dsn=os.getenv(
                "POSTGRES_DSN",
                "postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch",
            ),
            embedding_model=os.getenv("EMBEDDING_MODEL", "all-MiniLM-L6-v2"),
        )
