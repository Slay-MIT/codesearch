"""Thin wrapper over sentence-transformers.

The import is lazy (inside __init__) so unit tests can run without torch.
"""
from __future__ import annotations

from src.windows import embed_in_windows

EMBEDDING_DIM = 384  # all-MiniLM-L6-v2


class Embedder:
    def __init__(self, model_name: str = "all-MiniLM-L6-v2", batch_size: int = 32):
        from sentence_transformers import SentenceTransformer  # lazy: pulls in torch

        self._model = SentenceTransformer(model_name)
        self._batch_size = batch_size

    @property
    def max_tokens(self) -> int:
        """Word-pieces of text the model reads; the rest is dropped. Two of its
        `max_seq_length` slots go to the [CLS] and [SEP] markers."""
        return self._model.max_seq_length - 2

    def count_tokens(self, text: str) -> int:
        # Counting only, so any length is fine. Without verbose=False the tokenizer announces "indexing
        # errors" at the first line longer than the model reads, in the middle of a healthy run.
        return len(self._model.tokenizer(text, add_special_tokens=False, verbose=False)["input_ids"])

    def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        vectors = self._model.encode(
            texts, batch_size=self._batch_size, show_progress_bar=False
        )
        return [[float(x) for x in v] for v in vectors]

    def embed_windows(self, texts: list[str]) -> list[list[list[float]]]:
        """One vector per window of each text, so no part of a chunk goes unread."""
        return embed_in_windows(texts, self.embed, self.count_tokens, self.max_tokens)
