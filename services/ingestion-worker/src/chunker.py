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
    """
    paragraphs = [p for p in text.split("\n\n") if p.strip()]
    if not paragraphs:
        return []

    chunks: list[Chunk] = []
    current_parts: list[str] = []
    current_len = 0
    current_start_line = 1
    line_cursor = 1

    for para in paragraphs:
        para_lines = para.count("\n") + 1
        para_len = len(para)

        if current_parts and current_len + para_len > max_chars:
            chunks.append(
                Chunk(
                    content="\n\n".join(current_parts),
                    start_line=current_start_line,
                    end_line=line_cursor - 1,
                )
            )
            current_parts = []
            current_len = 0
            current_start_line = line_cursor

        current_parts.append(para)
        current_len += para_len
        line_cursor += para_lines + 1  # +1 for the blank line separator

    if current_parts:
        chunks.append(
            Chunk(
                content="\n\n".join(current_parts),
                start_line=current_start_line,
                end_line=line_cursor - 1,
            )
        )

    return chunks


def chunk_file(text: str, file_path: str) -> list[Chunk]:
    """Dispatch to the right chunker based on file extension."""
    if file_path.endswith(".md"):
        return chunk_markdown(text)
    return chunk_code(text)
