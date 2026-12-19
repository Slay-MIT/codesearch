"""Writes chunk records to the OpenSearch (BM25) index.

Bulk-action building and the index mapping are pure functions so they can be
tested without a live cluster. `opensearchpy` is imported lazily.
"""
from __future__ import annotations

from typing import Iterable

from src.models import ChunkRecord
from src.symbols import defined_names

INDEX_NAME = "code_chunks"


def field_properties() -> dict:
    """Field mappings only. Split out because adding *new* fields to an existing
    index is allowed via put_mapping, whereas changing analyzers is not."""
    return {
        "repo": {"type": "keyword"},
        "path": {"type": "keyword"},
        "language": {"type": "keyword"},
        "stars": {"type": "integer"},
        "pushed_at": {"type": "date"},
        "start_line": {"type": "integer"},
        "end_line": {"type": "integer"},
        "content": {
            "type": "text",
            "analyzer": "code_index",
            "search_analyzer": "code_search",
        },
        # Names this chunk defines (src/symbols.py). Whole names only, no camelCase
        # splitting: a query for "adapter" must not count as defining `HTTPAdapter`.
        "defines": {"type": "text", "analyzer": "code_names"},
    }


def derived_fields(content: str, language: str) -> dict:
    """Fields computed from a chunk's text at index time. `src.reindex` recomputes
    them for chunks already stored, so a better extractor needs no re-ingestion."""
    return {"defines": defined_names(content, language)}


def index_mapping() -> dict:
    """Index settings + mapping.

    `content` uses a code-aware analyzer in two steps:
    1. The tokenizer cuts at every character that cannot be part of an
       identifier (brackets, dots, commas, quotes, spaces), so
       `def merge_contextvars(logger):` yields `merge_contextvars` whole. It once
       cut at whitespace only: the whole name then existed only where prose
       mentioned it, and docs outranked the code that defines it.
    2. word_delimiter_graph splits `_` and case changes, so "rate limiter"
       finds `RateLimiter`; preserve_original keeps the whole identifier too,
       and it is the rarer token, so an exact-name query scores highest.
    flatten_graph is required when a graph filter is used at index time.
    Changing any of this needs a reindex (`python -m src.reindex`).
    """
    split = {
        "type": "word_delimiter_graph",
        "preserve_original": True,
        "split_on_case_change": True,
        "split_on_numerics": True,
    }
    return {
        "settings": {
            "analysis": {
                "tokenizer": {
                    # Letters, digits and `_` (any script); everything else separates tokens.
                    "code_tokens": {"type": "pattern", "pattern": r"[^\p{L}\p{N}_]+"},
                },
                "filter": {"code_split": split},
                "analyzer": {
                    "code_index": {
                        "type": "custom",
                        "tokenizer": "code_tokens",
                        "filter": ["code_split", "lowercase", "flatten_graph"],
                    },
                    "code_search": {
                        "type": "custom",
                        "tokenizer": "code_tokens",
                        "filter": ["code_split", "lowercase"],
                    },
                    "code_names": {
                        "type": "custom",
                        "tokenizer": "code_tokens",
                        "filter": ["lowercase"],
                    },
                },
            }
        },
        "mappings": {"properties": field_properties()},
    }


def build_bulk_actions(records: Iterable[ChunkRecord], index: str = INDEX_NAME) -> list[dict]:
    """One idempotent 'index' action per record; _id is the deterministic chunk_id."""
    return [
        {
            "_op_type": "index",
            "_index": index,
            "_id": r.chunk_id,
            "_source": {
                "repo": r.repo,
                "path": r.path,
                "language": r.language,
                "stars": r.stars,
                "pushed_at": r.pushed_at or None,  # a "" would be rejected by the date mapping
                "start_line": r.start_line,
                "end_line": r.end_line,
                "content": r.content,
                **derived_fields(r.content, r.language),
            },
        }
        for r in records
    ]


class OpenSearchWriter:
    def __init__(self, host: str, index: str = INDEX_NAME):
        from opensearchpy import OpenSearch  # lazy
        from opensearchpy import helpers  # lazy

        self._client = OpenSearch(hosts=[host])
        self._helpers = helpers
        self._index = index

    def ensure_index(self) -> None:
        if not self._client.indices.exists(index=self._index):
            self._client.indices.create(index=self._index, body=index_mapping())
        else:
            # Index from an older version: add any new fields in place (no-op
            # for fields that already exist with the same type).
            self._client.indices.put_mapping(
                index=self._index, body={"properties": field_properties()}
            )

    def write(self, records: list[ChunkRecord]) -> int:
        """Bulk-index records; returns the number written."""
        if not records:
            return 0
        actions = build_bulk_actions(records, self._index)
        success, _ = self._helpers.bulk(self._client, actions, raise_on_error=True)
        return success
