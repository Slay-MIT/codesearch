"""Split a chunk into windows the embedding model can read whole.

all-MiniLM-L6-v2 reads at most 256 word-pieces and silently drops the rest. A typical
chunk here is ~560 (measured on the evaluation corpus: 88% are longer than 256), so a
single vector per chunk described only its first half. Instead each chunk gets one
vector per window, and search scores a chunk by its best window ("MaxP" in the
retrieval literature: Dai & Callan, 2019).

Pure functions: the tokenizer and the model are passed in, so tests use fakes.
"""
from __future__ import annotations

from typing import Callable

Vector = list[float]


def split_windows(content: str, count_tokens: Callable[[str], int], max_tokens: int) -> list[str]:
    """Consecutive runs of whole lines, each within `max_tokens`.

    Whole lines, so a window never starts mid-identifier. A single line longer than the
    budget becomes its own window (the model truncates it, as before). Windows with only
    whitespace are dropped; content with nothing else is returned as one window.
    """
    if max_tokens < 1:
        raise ValueError(f"max_tokens must be >= 1, got {max_tokens}")
    windows: list[str] = []
    lines: list[str] = []
    used = 0
    for line in content.split("\n"):
        cost = count_tokens(line) + 1  # +1 for the line break: errs on the side of smaller windows
        if lines and used + cost > max_tokens:
            windows.append("\n".join(lines))
            lines, used = [], 0
        lines.append(line)
        used += cost
    if lines:
        windows.append("\n".join(lines))
    return [w for w in windows if w.strip()] or [content]


def embed_in_windows(
    texts: list[str],
    embed: Callable[[list[str]], list[Vector]],
    count_tokens: Callable[[str], int],
    max_tokens: int,
) -> list[list[Vector]]:
    """One list of window vectors per text. All windows go to the model in one call
    (it batches internally), then are regrouped by text."""
    per_text = [split_windows(t, count_tokens, max_tokens) for t in texts]
    flat = [w for ws in per_text for w in ws]
    vectors = embed(flat)
    if len(vectors) != len(flat):
        raise RuntimeError(f"embedder returned {len(vectors)} vectors for {len(flat)} windows")
    grouped: list[list[Vector]] = []
    start = 0
    for ws in per_text:
        grouped.append(vectors[start : start + len(ws)])
        start += len(ws)
    return grouped
