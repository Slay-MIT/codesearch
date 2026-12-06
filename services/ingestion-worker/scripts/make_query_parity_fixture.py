"""Write reference query embeddings for the api's embedding-parity test.

The api embeds queries in Node (transformers.js, ONNX export of the same
model); chunks were embedded here with sentence-transformers. If the two
drift, semantic search silently degrades, so the api's parity test compares
its vectors against these.

Regenerate (needs torch, i.e. the .venv-full venv), from services/ingestion-worker:
    .venv-full\\Scripts\\python scripts/make_query_parity_fixture.py
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.embedder import EMBEDDING_DIM, Embedder  # noqa: E402

# Mix of natural-language queries and code-shaped ones (identifiers, symbols).
TEXTS = [
    "rate limiter",
    "how to retry an http request with exponential backoff",
    "def retry_with_backoff(fn, retries=3):",
    "RateLimiter",
    "parse json response and handle errors",
    "session.mount('https://', HTTPAdapter(max_retries=3))",
]

OUT = (
    Path(__file__).resolve().parents[3]
    / "apps" / "api" / "test" / "fixtures" / "query-embeddings.json"
)


def main() -> None:
    vectors = Embedder().embed(TEXTS)
    for t, v in zip(TEXTS, vectors):
        assert len(v) == EMBEDDING_DIM
        print(f"norm={math.sqrt(sum(x * x for x in v)):.6f}  {t!r}")
    payload = {
        "model": "sentence-transformers/all-MiniLM-L6-v2",
        "dim": EMBEDDING_DIM,
        "cases": [
            {"text": t, "vector": [round(x, 6) for x in v]}
            for t, v in zip(TEXTS, vectors)
        ],
    }
    OUT.write_text(json.dumps(payload) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
