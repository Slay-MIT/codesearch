import pytest

from src.chunker import chunk_code, chunk_markdown, chunk_file


class TestChunkCode:
    def test_empty_text_returns_no_chunks(self):
        assert chunk_code("") == []

    def test_short_file_returns_single_chunk(self):
        text = "\n".join(f"line {i}" for i in range(10))
        chunks = chunk_code(text, max_lines=60, overlap=10)
        assert len(chunks) == 1
        assert chunks[0].start_line == 1
        assert chunks[0].end_line == 10

    def test_long_file_produces_overlapping_windows(self):
        text = "\n".join(f"line {i}" for i in range(150))
        chunks = chunk_code(text, max_lines=60, overlap=10)
        # step = 50, lines = 150 -> starts at 0, 50, 100 -> 3 chunks
        assert len(chunks) == 3
        assert chunks[0].start_line == 1
        assert chunks[0].end_line == 60
        # second chunk should start before the first one ends (the overlap)
        assert chunks[1].start_line < chunks[0].end_line
        assert chunks[-1].end_line == 150

    def test_last_chunk_is_not_dropped_when_shorter_than_window(self):
        text = "\n".join(f"line {i}" for i in range(65))
        chunks = chunk_code(text, max_lines=60, overlap=10)
        assert chunks[-1].end_line == 65

    def test_no_chunk_exceeds_max_lines(self):
        text = "\n".join(f"line {i}" for i in range(500))
        chunks = chunk_code(text, max_lines=60, overlap=10)
        for c in chunks:
            assert (c.end_line - c.start_line + 1) <= 60

    @pytest.mark.parametrize("max_lines,overlap", [(0, 0), (-5, 0)])
    def test_invalid_max_lines_raises(self, max_lines, overlap):
        with pytest.raises(ValueError):
            chunk_code("a\nb\nc", max_lines=max_lines, overlap=overlap)

    @pytest.mark.parametrize("max_lines,overlap", [(10, 10), (10, 15), (10, -1)])
    def test_invalid_overlap_raises(self, max_lines, overlap):
        with pytest.raises(ValueError):
            chunk_code("a\nb\nc", max_lines=max_lines, overlap=overlap)


class TestChunkMarkdown:
    def test_empty_text_returns_no_chunks(self):
        assert chunk_markdown("") == []

    def test_single_paragraph(self):
        chunks = chunk_markdown("Just one paragraph here.")
        assert len(chunks) == 1
        assert chunks[0].content == "Just one paragraph here."

    def test_multiple_small_paragraphs_pack_into_one_chunk(self):
        text = "Para one.\n\nPara two.\n\nPara three."
        chunks = chunk_markdown(text, max_chars=2000)
        assert len(chunks) == 1
        assert "Para one." in chunks[0].content
        assert "Para three." in chunks[0].content

    def test_large_paragraphs_split_across_chunks(self):
        para_a = "A" * 1500
        para_b = "B" * 1500
        text = f"{para_a}\n\n{para_b}"
        chunks = chunk_markdown(text, max_chars=2000)
        assert len(chunks) == 2
        assert para_a in chunks[0].content
        assert para_b in chunks[1].content


def _ranges(text: str, **kw) -> list[tuple[int, int]]:
    """Line ranges, after checking every chunk is exactly those lines of the source."""
    lines = text.splitlines()
    chunks = chunk_markdown(text, **kw)
    for c in chunks:
        assert c.content == "\n".join(lines[c.start_line - 1 : c.end_line])
        assert lines[c.start_line - 1].strip() and lines[c.end_line - 1].strip()
    return [(c.start_line, c.end_line) for c in chunks]


class TestChunkMarkdownLineNumbers:
    """Regression: ranges were rebuilt from filtered paragraphs, so "Intro\\n\\nBody"
    (3 lines) ended at line 4, and every extra blank line shifted later chunks."""

    def test_single_paragraph(self):
        assert _ranges("one\ntwo\nthree") == [(1, 3)]

    def test_multiple_paragraphs(self):
        assert _ranges("Intro\n\nBody") == [(1, 3)]

    def test_leading_blank_lines(self):
        assert _ranges("\n\n\nIntro\nmore\n\nBody") == [(4, 7)]

    def test_consecutive_blank_lines(self):
        assert _ranges("a\n\n\n\nb\n\n\nc") == [(1, 8)]

    def test_trailing_blank_lines(self):
        assert _ranges("a\n\nb\n\n\n\n") == [(1, 3)]

    def test_no_final_newline_matches_final_newline(self):
        assert _ranges("a\n\nb") == _ranges("a\n\nb\n") == [(1, 3)]

    def test_crlf_line_endings(self):
        text = "Intro\r\n\r\nBody\r\nmore\r\n"
        assert _ranges(text) == [(1, 4)]
        assert "\r" not in chunk_markdown(text)[0].content

    def test_crlf_paragraphs_still_split_at_max_chars(self):
        text = "A" * 1500 + "\r\n\r\n" + "B" * 1500
        assert _ranges(text, max_chars=2000) == [(1, 1), (3, 3)]

    def test_whitespace_only_line_separates_paragraphs(self):
        text = "A" * 1500 + "\n   \t\n" + "B" * 1500
        assert _ranges(text, max_chars=2000) == [(1, 1), (3, 3)]

    def test_forced_boundaries_keep_source_lines(self):
        a, b, c = "A" * 900, "B" * 900, "C" * 900
        text = f"\n{a}\n{a}\n\n\n{b}\n\n{c}\n"
        # a-block (2 lines, 1801 chars) fills one chunk; b and c pack together.
        assert _ranges(text, max_chars=2000) == [(2, 3), (6, 8)]

    def test_oversized_paragraph_is_kept_whole(self):
        assert _ranges("X" * 5000 + "\n\nshort", max_chars=2000) == [(1, 1), (3, 3)]

    @pytest.mark.parametrize(
        "text, max_chars, expected",
        [
            pytest.param("a\n\nb", 2, [(1, 1), (3, 3)], id="tiny-budget-content-is-4-chars"),
            pytest.param("A" * 1000 + "\n\n" + "B" * 1000, 2000, [(1, 1), (3, 3)], id="2x1000-is-2002-chars"),
            pytest.param("a" + "\n" * 4000 + "b", 2000, [(1, 1), (4001, 4001)], id="4000-blank-lines-is-4002-chars"),
            pytest.param("A" * 999 + "\n\n" + "B" * 999, 2000, [(1, 3)], id="1998-chars-still-fits"),
        ],
    )
    def test_budget_counts_the_blank_lines_between_paragraphs(self, text, max_chars, expected):
        assert _ranges(text, max_chars=max_chars) == expected

    def test_every_multi_paragraph_chunk_respects_the_budget(self):
        text = "\n\n".join(("p%d " % i) * (i % 40 + 1) + ("\n" * (i % 5)) for i in range(300))
        for budget in (50, 200, 2000):
            chunks = chunk_markdown(text, max_chars=budget)
            for c in chunks:
                has_blank_line = any(not line.strip() for line in c.content.split("\n"))
                # Only a single (oversized) paragraph may exceed the budget; a chunk that joined
                # several paragraphs contains a blank line and must fit.
                assert len(c.content) <= budget or not has_blank_line

    def test_empty_and_whitespace_only(self):
        assert chunk_markdown("") == []
        assert chunk_markdown("\n\n  \n\t\n") == []
        assert chunk_markdown("\r\n\r\n") == []


class TestChunkFileDispatch:
    def test_md_files_use_markdown_chunker(self):
        chunks = chunk_file("Some text.\n\nMore text.", "README.md")
        assert len(chunks) == 1

    def test_code_files_use_code_chunker(self):
        text = "\n".join(f"line {i}" for i in range(100))
        chunks = chunk_file(text, "main.py")
        assert len(chunks) == 2
