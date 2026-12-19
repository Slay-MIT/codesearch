"""reembed() with fakes: every stored chunk gets its windows rewritten, page by page."""
from src.reembed import reembed


class FakeStore:
    def __init__(self, chunks):
        self.chunks = chunks
        self.schema_ensured = False
        self.written = []

    def ensure_schema(self):
        self.schema_ensured = True

    def iter_chunks(self, page_size=128):
        for i in range(0, len(self.chunks), page_size):
            yield self.chunks[i : i + page_size]

    def replace_windows(self, chunk_ids, window_embeddings):
        self.written.append((chunk_ids, window_embeddings))
        return sum(len(w) for w in window_embeddings)


class FakeEmbedder:
    def embed_windows(self, texts):
        return [[[1.0]] * len(t.split("\n")) for t in texts]  # one window per line


def test_rewrites_the_windows_of_every_chunk_page_by_page():
    store = FakeStore([("a", "x"), ("b", "y\nz"), ("c", "w")])
    assert reembed(store, FakeEmbedder(), page_size=2) == (3, 4)
    assert store.schema_ensured  # creates chunk_windows on an older database first
    assert [ids for ids, _ in store.written] == [["a", "b"], ["c"]]
    assert store.written[0][1] == [[[1.0]], [[1.0], [1.0]]]


def test_an_empty_database_is_a_no_op():
    store = FakeStore([])
    assert reembed(store, FakeEmbedder()) == (0, 0)
    assert store.written == []
