"""Fetches repo metadata, file listings and file content from GitHub.

Design notes:
  - Content comes from the repo *archive* (`GET /repos/{o}/{n}/tarball`): one
    request for the whole repo, however many files it has. Fetching files one
    by one cost a request each, so 15 repos needed ~1000 requests and a token.
  - The archive is downloaded to a temp file *before* it is read. Embedding a
    large repo takes minutes, and reading straight from the socket would hold
    the connection open (and half-consumed) all that time.
  - Archive members are read in memory and never extracted, so a hostile path
    such as `../../x` cannot write outside the temp file.
  - `list_files` uses the Git Trees API and downloads no content; only
    `--dry-run` needs it. Both paths share `_is_wanted`, so a dry run predicts
    what a real run ingests.
  - Retries (via tenacity) only wrap transient failures (connection errors,
    5xx). A 403 rate-limit or 404 not-found is raised immediately as a
    distinct exception type so the pipeline can decide how to react, rather
    than retrying something that will never succeed.
"""
from __future__ import annotations

import logging
import tarfile
import tempfile
import zlib
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from typing import IO

import requests
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

from src.config import IngestionConfig, RepoSpec

logger = logging.getLogger(__name__)

GITHUB_API_BASE = "https://api.github.com"
MAX_ARCHIVE_BYTES = 200 * 1024 * 1024  # compressed; zod, the largest in the corpus, is ~10 MB
_DOWNLOAD_CHUNK_BYTES = 1024 * 1024
_SYMLINK_MODE = "120000"  # git's file mode for symlinks


class GitHubRateLimitError(Exception):
    """Raised on a 403/429 that looks like a rate limit, not a permissions issue."""


class GitHubNotFoundError(Exception):
    """Raised on a 404 — repo renamed/deleted/private, or bad path."""


class GitHubArchiveError(Exception):
    """Raised when a repo's archive is too large or unreadable. Affects that repo only."""


@dataclass(frozen=True)
class RepoFile:
    path: str
    size: int


@dataclass(frozen=True)
class FetchedFile:
    path: str
    text: str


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


def _is_wanted(path: str, size: int, config: IngestionConfig) -> bool:
    """The include/exclude/size filters, shared by `list_files` and `iter_files`."""
    if not any(path.endswith(ext) for ext in config.include_extensions):
        return False
    if is_excluded(path, config.exclude_path_fragments):
        return False
    if size > config.max_file_size_bytes:
        logger.info("Skipping %s (%d bytes > max)", path, size)
        return False
    return True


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
        return self._request(url, timeout=15, **kwargs)

    def _request(self, url: str, **kwargs) -> requests.Response:
        """One GET, with failures mapped to our exception types. Callers add the retry."""
        try:
            resp = self._session.get(url, **kwargs)
        except (requests.ConnectionError, requests.Timeout) as exc:
            raise _TransientError(f"Network error for {url}: {exc}") from exc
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
            # A symlink is a blob too. Skip it, as iter_files does: its target is already listed.
            if entry.get("type") != "blob" or entry.get("mode") == _SYMLINK_MODE:
                continue
            path = entry["path"]
            size = entry.get("size", 0)
            if _is_wanted(path, size, config):
                files.append(RepoFile(path=path, size=size))

        return files

    @_retryable()
    def _download_archive(self, owner: str, name: str, dest: IO[bytes]) -> None:
        """Download the default branch's archive into `dest`. Safe to retry: starts over."""
        dest.seek(0)
        dest.truncate()
        url = f"{GITHUB_API_BASE}/repos/{owner}/{name}/tarball"
        # `timeout` is per socket read, not for the whole download.
        with self._request(url, timeout=30, stream=True) as resp:
            received = 0
            try:
                for block in resp.iter_content(_DOWNLOAD_CHUNK_BYTES):
                    received += len(block)
                    if received > MAX_ARCHIVE_BYTES:
                        raise GitHubArchiveError(
                            f"Archive of {owner}/{name} is over {MAX_ARCHIVE_BYTES} bytes"
                        )
                    dest.write(block)
            except (requests.ConnectionError, requests.exceptions.ChunkedEncodingError) as exc:
                raise _TransientError(f"Download of {url} was cut off: {exc}") from exc
        dest.seek(0)

    def iter_files(self, repo: RepoSpec, config: IngestionConfig) -> Iterator[FetchedFile]:
        """Yield the repo's files that pass the filters in `config`, with their text.

        Costs one request. Lazy: the download starts on the first `next()`, and
        only one file's text is held in memory at a time.
        """
        with tempfile.TemporaryFile() as archive:
            self._download_archive(repo.owner, repo.name, archive)
            try:
                with tarfile.open(fileobj=archive, mode="r:*") as tar:
                    for member in tar:
                        if not member.isfile():  # directories, symlinks, submodules
                            continue
                        # Everything sits under one "<owner>-<name>-<sha>/" folder.
                        path = member.name.partition("/")[2]
                        if not _is_wanted(path, member.size, config):
                            continue
                        data = tar.extractfile(member).read()
                        yield FetchedFile(path=path, text=data.decode("utf-8", errors="replace"))
            except (tarfile.TarError, EOFError, OSError, zlib.error) as exc:
                raise GitHubArchiveError(
                    f"Unreadable archive for {repo.full_name}: {exc}"
                ) from exc
