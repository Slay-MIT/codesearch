"""Writes chunk records to the OpenSearch (BM25) index.

Bulk-action building and the index mapping are pure functions so they can be
tested without a live cluster. `opensearchpy` is imported lazily.
"""
from __future__ import annotations

from typing import Iterable

from src.models import ChunkRecord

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
    }


def index_mapping() -> dict:
    """Index settings + mapping.

    `content` uses a code-aware analyzer: the standard analyzer keeps
    `retry_with_backoff` / `RateLimiter` as single tokens, so a query for
    "rate limiter" would never match. word_delimiter_graph splits on `_`,
    punctuation and case changes, and preserve_original keeps the whole
    identifier so exact-identifier queries still score highest.
    flatten_graph is required when a graph filter is used at index time.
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
                "filter": {"code_split": split},
                "analyzer": {
                    "code_index": {
                        "type": "custom",
                        "tokenizer": "whitespace",
                        "filter": ["code_split", "lowercase", "flatten_graph"],
                    },
                    "code_search": {
                        "type": "custom",
                        "tokenizer": "whitespace",
                        "filter": ["code_split", "lowercase"],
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
