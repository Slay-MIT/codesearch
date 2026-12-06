"""Thin wrapper over sentence-transformers.

The import is lazy (inside __init__) so unit tests can run without torch.
"""
from __future__ import annotations

EMBEDDING_DIM = 384  # all-MiniLM-L6-v2


class Embedder:
    def __init__(self, model_name: str = "all-MiniLM-L6-v2", batch_size: int = 32):
        from sentence_transformers import SentenceTransformer  # lazy: pulls in torch

        self._model = SentenceTransformer(model_name)
        self._batch_size = batch_size

    def embed(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        vectors = self._model.encode(
            texts, batch_size=self._batch_size, show_progress_bar=False
        )
        return [[float(x) for x in v] for v in vectors]
