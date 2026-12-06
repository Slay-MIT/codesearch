"""Command-line entrypoint: `python -m src.cli [options]`."""
from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

from src.config import ServiceConfig, load_ingestion_config
from src.github_fetcher import GitHubRateLimitError

DEFAULT_CONFIG = Path(__file__).resolve().parent.parent / "config" / "repos.yaml"


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="ingestion-worker",
        description="Fetch, chunk, embed and index repos into OpenSearch + pgvector.",
    )
    p.add_argument("--config", type=Path, default=DEFAULT_CONFIG, help="path to repos.yaml")
    p.add_argument(
        "--repo",
        action="append",
        dest="repos",
        metavar="OWNER/NAME",
        help="only ingest this repo (repeatable); default: all in config",
    )
    p.add_argument("--max-files", type=int, default=None, help="cap files per repo (smoke tests)")
    p.add_argument("--batch-size", type=int, default=64, help="chunks per embed/write batch")
    p.add_argument("-v", "--verbose", action="store_true")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    try:
        config = load_ingestion_config(args.config)
    except (FileNotFoundError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    only = set(args.repos) if args.repos else None
    if only:
        unknown = only - {r.full_name for r in config.repos}
        if unknown:
            print(f"error: repos not in config: {', '.join(sorted(unknown))}", file=sys.stderr)
            return 2

    # Heavy modules are imported only once we know we're actually running.
    from src.embedder import Embedder
    from src.github_fetcher import GitHubRepoFetcher
    from src.opensearch_writer import OpenSearchWriter
    from src.pipeline import IngestionPipeline
    from src.vector_store import PgVectorStore

    svc = ServiceConfig.from_env()
    lexical = OpenSearchWriter(svc.opensearch_host)
    vector = PgVectorStore(svc.postgres_dsn)
    try:
        lexical.ensure_index()
        vector.ensure_schema()
        pipeline = IngestionPipeline(
            fetcher=GitHubRepoFetcher(token=svc.github_token),
            embedder=Embedder(svc.embedding_model),
            lexical_writer=lexical,
            vector_writer=vector,
            batch_size=args.batch_size,
        )
        stats = pipeline.run(config, only_repos=only, max_files_per_repo=args.max_files)
    except GitHubRateLimitError as exc:
        print(f"error: GitHub rate limit hit (set GITHUB_TOKEN?): {exc}", file=sys.stderr)
        return 3
    finally:
        vector.close()

    print(
        f"done: {stats.repos_processed} repos, {stats.files_processed} files, "
        f"{stats.chunks_written} chunks ({stats.files_skipped} files skipped)"
    )
    if stats.repos_failed:
        print(f"failed repos: {', '.join(stats.repos_failed)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
