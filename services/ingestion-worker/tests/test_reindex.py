"""Unit tests for src.reindex with fakes: the guard rails and the rebuilt documents, not
OpenSearch itself (the real copy is covered in tests/integration/test_live_stores.py)."""
import pytest

from src.opensearch_writer import index_mapping
from src.reindex import ReindexError, rebuild_actions, reindex

STORED = [
    {"_id": "a", "_source": {"repo": "o/r", "language": "py", "content": "def retry(fn): ...", "defines": []}},
    {"_id": "b", "_source": {"repo": "o/r", "language": "md", "content": "# Retry"}},
]


class FakeIndices:
    def __init__(self, existing):
        self.existing = set(existing)
        self.created = {}
        self.refreshed = []

    def exists(self, index):
        return index in self.existing

    def create(self, index, body):
        self.existing.add(index)
        self.created[index] = body

    def refresh(self, index):
        self.refreshed.append(index)


class FakeClient:
    def __init__(self, existing=("old",), counts=None):
        self.indices = FakeIndices(existing)
        self.counts = counts or {"old": 2, "new": 2}

    def count(self, index):
        return {"count": self.counts[index]}


def fake_helpers(errors=()):
    written = []

    def scan(client, index, query):
        assert index == "old"
        return iter(STORED)

    def bulk(client, actions, **kwargs):
        written.extend(actions)
        return len(written), list(errors)

    return scan, bulk, written


def test_rebuilt_documents_keep_their_id_and_get_fresh_derived_fields():
    actions = list(rebuild_actions(STORED, "new"))
    assert [a["_id"] for a in actions] == ["a", "b"]
    assert actions[0]["_index"] == "new"
    assert actions[0]["_source"]["defines"] == ["retry"]  # stale [] replaced
    assert actions[1]["_source"]["defines"] == []  # markdown defines nothing
    assert STORED[0]["_source"]["defines"] == []  # input not mutated


def test_creates_dest_with_the_current_mapping_and_copies_everything():
    client = FakeClient()
    scan, bulk, written = fake_helpers()
    assert reindex(client, "old", "new", scan=scan, bulk=bulk) == 2
    assert client.indices.created == {"new": index_mapping()}
    assert len(written) == 2
    assert client.indices.refreshed == ["new"]  # searchable as soon as it returns


@pytest.mark.parametrize(
    "existing,source,dest,message",
    [
        (("old",), "old", "old", "must differ"),
        ((), "old", "new", "does not exist"),
        (("old", "new"), "old", "new", "already exists"),  # never overwrite
    ],
)
def test_refuses_unsafe_requests_before_writing_anything(existing, source, dest, message):
    client = FakeClient(existing=existing)
    scan, bulk, written = fake_helpers()
    with pytest.raises(ReindexError, match=message):
        reindex(client, source, dest, scan=scan, bulk=bulk)
    assert client.indices.created == {} and written == []


def test_reports_chunks_that_failed_to_copy():
    scan, bulk, _ = fake_helpers(errors=[{"index": {"_id": "a"}}])
    with pytest.raises(ReindexError, match="1 chunks failed"):
        reindex(FakeClient(), "old", "new", scan=scan, bulk=bulk)


def test_detects_a_partial_copy():
    scan, bulk, _ = fake_helpers()
    with pytest.raises(ReindexError, match="copied 1 chunks but 'old' holds 2"):
        reindex(FakeClient(counts={"old": 2, "new": 1}), "old", "new", scan=scan, bulk=bulk)
