"""Splits file contents into retrieval-sized chunks.

Code is chunked by line windows with overlap (preserves local context across
a chunk boundary, e.g. a function split across two chunks still has some
surrounding lines in both). Markdown is chunked by blank-line-delimited
paragraphs/sections, since line-window chunking would slice sentences oddly.

These are pure functions deliberately: no file I/O, no network calls. That's
what makes them cheaply unit-testable without any of the infra running.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Chunk:
    content: str
    start_line: int
    end_line: int


def chunk_code(text: str, max_lines: int = 60, overlap: int = 10) -> list[Chunk]:
    """Slide a window of `max_lines` over the file, stepping by
    `max_lines - overlap` each time. Overlap must be smaller than max_lines.
    """
    if max_lines <= 0:
        raise ValueError("max_lines must be positive")
    if overlap < 0 or overlap >= max_lines:
        raise ValueError("overlap must be in [0, max_lines)")

    lines = text.splitlines()
    if not lines:
        return []

    step = max_lines - overlap
    chunks: list[Chunk] = []
    start = 0
    while start < len(lines):
        end = min(start + max_lines, len(lines))
        chunk_lines = lines[start:end]
        chunks.append(
            Chunk(
                content="\n".join(chunk_lines),
                start_line=start + 1,  # 1-indexed for human-readable citations
                end_line=end,
            )
        )
        if end == len(lines):
            break
        start += step

    return chunks


def chunk_markdown(text: str, max_chars: int = 2000) -> list[Chunk]:
    """Split on blank lines into paragraphs/sections, then greedily pack
    paragraphs into chunks up to max_chars so we don't emit one chunk per
    tiny paragraph.

    Paragraphs are found as runs of non-blank lines *in the original line list*,
    so start_line/end_line always point at the source (LF or CRLF, any number of
    blank lines between paragraphs). A chunk's content is the original lines from
    its first paragraph to its last, blank lines included, so line N of the
    content is line start_line + N - 1 of the file.
    """
    lines = text.splitlines()

    # (first, last) 0-based indices of each run of non-blank lines.
    paragraphs: list[tuple[int, int]] = []
    start: int | None = None
    for i, line in enumerate(lines):
        if line.strip():
            if start is None:
                start = i
        elif start is not None:
            paragraphs.append((start, i - 1))
            start = None
    if start is not None:
        paragraphs.append((start, len(lines) - 1))
    if not paragraphs:
        return []

    def make_chunk(first: int, last: int) -> Chunk:
        return Chunk(
            content="\n".join(lines[first : last + 1]),
            start_line=first + 1,  # 1-indexed, like chunk_code
            end_line=last + 1,
        )

    chunks: list[Chunk] = []
    # starts[i] = characters before line i when lines are joined with "\n" (each line + 1 separator),
    # so the joined length of lines a..b is starts[b + 1] - starts[a] - 1, blank lines included.
    starts = [0]
    for line in lines:
        starts.append(starts[-1] + len(line) + 1)

    def span_len(first: int, last: int) -> int:
        return starts[last + 1] - starts[first] - 1

    chunk_first, chunk_last = paragraphs[0]
    for first, last in paragraphs[1:]:
        # Budget the real content: the blank lines between paragraphs are part of the chunk.
        # A single oversized paragraph is never split; it just ends up alone in its chunk.
        if span_len(chunk_first, last) > max_chars:
            chunks.append(make_chunk(chunk_first, chunk_last))
            chunk_first = first
        chunk_last = last

    chunks.append(make_chunk(chunk_first, chunk_last))
    return chunks


def chunk_file(text: str, file_path: str) -> list[Chunk]:
    """Dispatch to the right chunker based on file extension."""
    if file_path.endswith(".md"):
        return chunk_markdown(text)
    return chunk_code(text)
