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


class TestChunkFileDispatch:
    def test_md_files_use_markdown_chunker(self):
        chunks = chunk_file("Some text.\n\nMore text.", "README.md")
        assert len(chunks) == 1

    def test_code_files_use_code_chunker(self):
        text = "\n".join(f"line {i}" for i in range(100))
        chunks = chunk_file(text, "main.py")
        assert len(chunks) == 2
