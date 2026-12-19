"""Copy an OpenSearch index into a new one built with the current mapping.

    python -m src.reindex --source code_chunks --dest code_chunks_v2

Analyzers cannot be changed on an existing index, and fields computed from a chunk's
text (`derived_fields`, e.g. `defines`) only exist for chunks written since they were
added. This rebuilds both from the chunks already stored: no GitHub requests and no
re-embedding, so the corpus and its chunk ids stay exactly the same. The source index
is never modified or deleted; point the api at the new one with `OPENSEARCH_INDEX`.
"""
from __future__ import annotations

import argparse
import sys
from typing import Any, Callable, Iterable, Iterator

from src.config import ServiceConfig
from src.opensearch_writer import derived_fields, index_mapping

# Generous: the client's 10 s default is too tight for a bulk request on a busy laptop.
REQUEST_TIMEOUT_S = 120


class ReindexError(RuntimeError):
    pass


def rebuild_actions(hits: Iterable[dict], dest: str) -> Iterator[dict]:
    """One index action per stored chunk: same id and fields, derived fields recomputed."""
    for hit in hits:
        source = dict(hit["_source"])
        source.update(derived_fields(source.get("content", ""), source.get("language", "")))
        yield {"_op_type": "index", "_index": dest, "_id": hit["_id"], "_source": source}


def reindex(
    client: Any,
    source: str,
    dest: str,
    scan: Callable[..., Iterable[dict]] | None = None,
    bulk: Callable[..., tuple] | None = None,
) -> int:
    """Create `dest` with the current mapping, copy every chunk of `source` into it, and
    return how many were copied. Refuses to touch an existing `dest`. `scan`/`bulk`
    default to opensearch-py's helpers; tests pass fakes."""
    if source == dest:
        raise ReindexError("source and dest must differ")
    if not client.indices.exists(index=source):
        raise ReindexError(f"source index {source!r} does not exist")
    if client.indices.exists(index=dest):
        raise ReindexError(f"dest index {dest!r} already exists; pick a new name or delete it first")
    if scan is None or bulk is None:
        from opensearchpy import helpers  # lazy

        scan, bulk = scan or helpers.scan, bulk or helpers.bulk

    client.indices.create(index=dest, body=index_mapping())
    hits = scan(client, index=source, query={"query": {"match_all": {}}})
    _, errors = bulk(
        client, rebuild_actions(hits, dest), raise_on_error=False, request_timeout=REQUEST_TIMEOUT_S
    )
    if errors:
        raise ReindexError(f"{len(errors)} chunks failed to copy, first: {errors[0]}")
    client.indices.refresh(index=dest)

    expected = client.count(index=source)["count"]
    copied = client.count(index=dest)["count"]
    if copied != expected:
        raise ReindexError(f"copied {copied} chunks but {source!r} holds {expected}")
    return copied


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="reindex", description=__doc__.split("\n")[0])
    p.add_argument("--source", required=True, help="existing index to copy from (left untouched)")
    p.add_argument("--dest", required=True, help="new index to create with the current mapping")
    args = p.parse_args(argv)

    from opensearchpy import OpenSearch  # lazy: unit tests never need the client

    client = OpenSearch(hosts=[ServiceConfig.from_env().opensearch_host])
    try:
        n = reindex(client, args.source, args.dest)
    except ReindexError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(f"copied {n} chunks from {args.source} to {args.dest} (current mapping, derived fields recomputed)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
