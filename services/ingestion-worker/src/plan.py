"""Dry-run planning: what would an ingestion run cost, without doing it?

Listing a repo's files takes 2 GitHub requests (repo info + file tree); fetching
the content costs 1 request *per file*. Unauthenticated GitHub allows 60 requests
an hour, a token allows 5000, so a 15-repo corpus can only be ingested with a
token, and the numbers here show how close it is to the limit before any file is
downloaded, embedded or written. No embedder, no databases: just the fetcher.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Protocol

from src.config import IngestionConfig, RepoSpec
from src.github_fetcher import GitHubNotFoundError, RateLimit, RepoFile, RepoMetadata

logger = logging.getLogger(__name__)

LIST_REQUESTS_PER_REPO = 2  # GET /repos/{o}/{n} and GET .../git/trees/{branch}


class PlanFetcher(Protocol):
    def get_repo_metadata(self, owner: str, name: str) -> RepoMetadata: ...
    def list_files(self, repo: RepoSpec, config: IngestionConfig) -> list[RepoFile]: ...


@dataclass(frozen=True)
class RepoPlan:
    repo: str
    stars: int
    pushed_at: str
    files: int
    kilobytes: int

    @property
    def requests(self) -> int:
        return LIST_REQUESTS_PER_REPO + self.files


@dataclass
class IngestionPlan:
    repos: list[RepoPlan] = field(default_factory=list)
    failed: list[str] = field(default_factory=list)

    @property
    def files(self) -> int:
        return sum(r.files for r in self.repos)

    @property
    def requests_needed(self) -> int:
        """Requests a real run would make (a fresh process has an empty repo cache)."""
        return sum(r.requests for r in self.repos)


def quota_sufficient(plan: IngestionPlan, quota: RateLimit) -> bool:
    return quota.remaining >= plan.requests_needed


def format_report(plan: IngestionPlan, quota: RateLimit) -> str:
    """Human-readable table plus a verdict against the remaining quota."""
    lines = [f"{'repo':<36}{'stars':>8}  {'pushed':<10}{'files':>6}{'KB':>8}{'requests':>10}"]
    for r in plan.repos:
        lines.append(
            f"{r.repo:<36}{r.stars:>8}  {r.pushed_at[:10]:<10}{r.files:>6}{r.kilobytes:>8}{r.requests:>10}"
        )
    for name in plan.failed:
        lines.append(f"{name:<36}  NOT FOUND (renamed, deleted or private?)")

    resets = datetime.fromtimestamp(quota.reset, tz=timezone.utc).strftime("%H:%M UTC")
    lines.append("")
    lines.append(
        f"total: {len(plan.repos)} repos, {plan.files} files -> {plan.requests_needed} GitHub requests"
    )
    lines.append(f"quota: {quota.remaining}/{quota.limit} remaining, resets {resets}")
    if quota_sufficient(plan, quota):
        lines.append("verdict: OK, enough quota for a full run")
    else:
        short = plan.requests_needed - quota.remaining
        lines.append(
            f"verdict: NOT ENOUGH quota (short by {short}). "
            "Set GITHUB_TOKEN (5000/hour), use --max-files, or wait for the reset."
        )
    return "\n".join(lines)


def plan_ingestion(
    fetcher: PlanFetcher,
    config: IngestionConfig,
    only_repos: set[str] | None = None,
    max_files_per_repo: int | None = None,
) -> IngestionPlan:
    """Apply the same filters and `--max-files` cap as a real run, but download nothing."""
    plan = IngestionPlan()
    for repo in config.repos:
        if only_repos and repo.full_name not in only_repos:
            continue
        try:
            meta = fetcher.get_repo_metadata(repo.owner, repo.name)
            files = fetcher.list_files(repo, config)
        except GitHubNotFoundError as exc:
            logger.error("Skipping repo %s: %s", repo.full_name, exc)
            plan.failed.append(repo.full_name)
            continue
        if max_files_per_repo is not None:
            files = files[:max_files_per_repo]
        plan.repos.append(
            RepoPlan(
                repo=repo.full_name,
                stars=meta.stars,
                pushed_at=meta.pushed_at,
                files=len(files),
                kilobytes=round(sum(f.size for f in files) / 1024),
            )
        )
    return plan
