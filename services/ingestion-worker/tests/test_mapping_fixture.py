"""Drift guard between the Python writer and the TypeScript API's tests.

The API's integration tests build a scratch OpenSearch index from a committed
copy of the real mapping (apps/api/test/fixtures/code_chunks.index.json) so
they exercise the exact analyzers ingestion uses. If someone changes
`index_mapping()` without refreshing that copy, the API tests would silently
test a stale analyzer — this test fails instead.

To refresh the fixture after an intentional mapping change:
    python -c "import json; from src.opensearch_writer import index_mapping; \
open('../../apps/api/test/fixtures/code_chunks.index.json','w',newline='\\n').write( \
json.dumps(index_mapping(), indent=2, sort_keys=True)+'\\n')"

Same for the pgvector schema the API's semantic integration test creates
(apps/api/test/fixtures/code_chunks.schema.sql). To refresh it:
    python -c "from src.vector_store import SCHEMA_SQL; \
open('../../apps/api/test/fixtures/code_chunks.schema.sql','w',newline='\\n').write(SCHEMA_SQL)"
"""
import json
from pathlib import Path

from src.opensearch_writer import index_mapping
from src.vector_store import SCHEMA_SQL

FIXTURES = Path(__file__).resolve().parents[3] / "apps" / "api" / "test" / "fixtures"
FIXTURE = FIXTURES / "code_chunks.index.json"
SCHEMA_FIXTURE = FIXTURES / "code_chunks.schema.sql"


def test_api_index_fixture_matches_the_writers_mapping():
    assert FIXTURE.exists(), f"missing fixture {FIXTURE}"
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == index_mapping()


def test_api_schema_fixture_matches_the_vector_store_schema():
    assert SCHEMA_FIXTURE.exists(), f"missing fixture {SCHEMA_FIXTURE}"
    assert SCHEMA_FIXTURE.read_text(encoding="utf-8") == SCHEMA_SQL
