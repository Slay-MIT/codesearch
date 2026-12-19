"""split_windows / embed_in_windows with a fake tokenizer (1 token per word) and a fake model."""
import pytest

from src.windows import embed_in_windows, split_windows

words = lambda text: len(text.split())  # noqa: E731  fake tokenizer: one token per word


def test_short_content_is_one_window_unchanged():
    assert split_windows("def f():\n    return 1", words, 50) == ["def f():\n    return 1"]


def test_long_content_is_cut_at_line_boundaries_within_the_budget():
    content = "\n".join(f"line {i} has five words" for i in range(10))  # 5 words + 1 per line
    windows = split_windows(content, words, 13)
    assert windows == ["\n".join(content.split("\n")[i : i + 2]) for i in range(0, 10, 2)]
    assert "\n".join(windows) == content  # nothing lost, nothing repeated, order kept


def test_a_line_longer_than_the_budget_is_its_own_window():
    long_line = " ".join(["word"] * 30)
    assert split_windows(f"a\n{long_line}\nb", words, 10) == ["a", long_line, "b"]


def test_blank_windows_are_dropped_but_blank_content_still_gets_one():
    assert split_windows("x y z\n\n\n\n", words, 3) == ["x y z"]
    assert split_windows("\n\n", words, 3) == ["\n\n"]


def test_rejects_a_budget_below_one():
    with pytest.raises(ValueError):
        split_windows("x", words, 0)


def test_embeds_every_window_in_one_call_and_regroups_by_text():
    calls = []

    def fake_embed(texts):
        calls.append(texts)
        return [[float(len(t))] for t in texts]

    texts = ["a b\nc d", "short"]
    grouped = embed_in_windows(texts, fake_embed, words, 3)
    assert calls == [["a b", "c d", "short"]]  # one model call for both chunks
    assert grouped == [[[3.0], [3.0]], [[5.0]]]


def test_a_model_returning_the_wrong_number_of_vectors_is_an_error():
    with pytest.raises(RuntimeError, match="2 vectors for 3 windows"):
        embed_in_windows(["a\nb", "c"], lambda ts: [[0.0], [0.0]], words, 2)
