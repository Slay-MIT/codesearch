"""Fetches file trees and content from GitHub via the REST API.

Design notes:
  - Uses the Git Trees API (recursive=1) to list a repo's full file tree in
    one call, rather than walking directories one request at a time — avoids
    burning rate limit on large repos.
  - Filtering (extension/path/size) happens here, against the tree metadata,
    *before* any file content is downloaded — we never fetch a blob we're
    going to discard.
  - Retries (via tenacity) only wrap transient failures (connection errors,
    5xx). A 403 rate-limit or 404 not-found is raised immediately as a
    distinct exception type so the pipeline can decide how to react, rather
    than retrying something that will never succeed.
"""
from __future__ import annotations

import base64
import logging
from collections.abc import Iterable
from dataclasses import dataclass

import requests
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

from src.config import IngestionConfig, RepoSpec

logger = logging.getLogger(__name__)

GITHUB_API_BASE = "https://api.github.com"


class GitHubRateLimitError(Exception):
    """Raised on a 403/429 that looks like a rate limit, not a permissions issue."""


class GitHubNotFoundError(Exception):
    """Raised on a 404 — repo renamed/deleted/private, or bad path."""


@dataclass(frozen=True)
class RepoFile:
    path: str
    size: int


@dataclass(frozen=True)
class RepoMetadata:
    """Repo-level signals used for ranking (popularity + recency).

    `pushed_at` is GitHub's last-push time (ISO 8601, UTC) — a good, cheap
    proxy for "last commit": it comes in the same response we already need
    for the default branch, so it costs no extra API call.
    """

    stars: int = 0
    pushed_at: str = ""


@dataclass(frozen=True)
class RateLimit:
    """Core REST quota. `reset` is a Unix timestamp (seconds, UTC)."""

    limit: int
    remaining: int
    reset: int


def is_excluded(path: str, patterns: Iterable[str]) -> bool:
    """True if `path` matches any exclude pattern.

    - A pattern ending in `/` is a *directory name* (or a `a/b/` run of them) and
      only matches whole path segments: `test/` excludes `test/x.py` and
      `pkg/test/x.py` but NOT `latest/x.py` or `pytest/x.py`. (A plain substring
      match used to drop those too.)
    - Any other pattern is a *filename suffix*: `_test.go` excludes `a/b_test.go`.
    """
    padded = f"/{path}"
    for pattern in patterns:
        if pattern.endswith("/"):
            if f"/{pattern}" in padded:
                return True
        elif path.endswith(pattern):
            return True
    return False


class _TransientError(Exception):
    """Internal marker for errors tenacity should retry (5xx, connection drops)."""


def _retryable():
    return retry(
        retry=retry_if_exception_type(_TransientError),
        stop=stop_after_attempt(4),
        wait=wait_exponential(multiplier=1, min=1, max=10),
        reraise=True,
    )


class GitHubRepoFetcher:
    def __init__(self, token: str | None = None, session: requests.Session | None = None):
        self._session = session or requests.Session()
        headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        self._session.headers.update(headers)
        self._repo_info_cache: dict[tuple[str, str], dict] = {}

    @_retryable()
    def _get(self, url: str, **kwargs) -> requests.Response:
        resp = self._session.get(url, timeout=15, **kwargs)
        if resp.status_code in (403, 429):
            raise GitHubRateLimitError(
                f"GitHub API rate-limited or forbidden for {url}: {resp.text[:200]}"
            )
        if resp.status_code == 404:
            raise GitHubNotFoundError(f"Not found: {url}")
        if resp.status_code >= 500:
            raise _TransientError(f"Server error {resp.status_code} for {url}")
        resp.raise_for_status()
        return resp

    def _get_repo_info(self, owner: str, name: str) -> dict:
        """GET /repos/{owner}/{name}, cached so branch + metadata share one call."""
        key = (owner, name)
        if key not in self._repo_info_cache:
            resp = self._get(f"{GITHUB_API_BASE}/repos/{owner}/{name}")
            self._repo_info_cache[key] = resp.json()
        return self._repo_info_cache[key]

    def _get_default_branch(self, owner: str, name: str) -> str:
        return self._get_repo_info(owner, name)["default_branch"]

    def get_rate_limit(self) -> RateLimit:
        """Current core quota. GitHub does not count this call against the quota."""
        core = self._get(f"{GITHUB_API_BASE}/rate_limit").json()["resources"]["core"]
        return RateLimit(
            limit=int(core["limit"]), remaining=int(core["remaining"]), reset=int(core["reset"])
        )

    def get_repo_metadata(self, owner: str, name: str) -> RepoMetadata:
        info = self._get_repo_info(owner, name)
        return RepoMetadata(
            stars=int(info.get("stargazers_count", 0)),
            pushed_at=info.get("pushed_at") or "",
        )

    def list_files(self, repo: RepoSpec, config: IngestionConfig) -> list[RepoFile]:
        """List files in `repo` that pass the include/exclude/size filters
        in `config`. Does not download any file content.
        """
        branch = self._get_default_branch(repo.owner, repo.name)
        resp = self._get(
            f"{GITHUB_API_BASE}/repos/{repo.owner}/{repo.name}/git/trees/{branch}",
            params={"recursive": "1"},
        )
        tree = resp.json().get("tree", [])

        files: list[RepoFile] = []
        for entry in tree:
            if entry.get("type") != "blob":
                continue
            path = entry["path"]
            size = entry.get("size", 0)

            if not any(path.endswith(ext) for ext in config.include_extensions):
                continue
            if is_excluded(path, config.exclude_path_fragments):
                continue
            if size > config.max_file_size_bytes:
                logger.info("Skipping %s (%d bytes > max)", path, size)
                continue

            files.append(RepoFile(path=path, size=size))

        return files

    def fetch_file_content(self, owner: str, name: str, path: str) -> str:
        """Fetch and decode a single file's text content."""
        resp = self._get(f"{GITHUB_API_BASE}/repos/{owner}/{name}/contents/{path}")
        data = resp.json()
        if data.get("encoding") != "base64":
            raise ValueError(f"Unexpected encoding for {path}: {data.get('encoding')}")
        return base64.b64decode(data["content"]).decode("utf-8", errors="replace")
