import { type OpenSearchEndpoint, openSearchEndpoint, postSearch } from "./opensearch-http";
import { FacetsError, FacetSource, Facets, FacetValue } from "./types";

// Languages are file extensions, so a few dozen at most. Repos grow with the corpus: past
// this many, the least common ones are not offered as dropdown options (a typed repo filter
// still works). Revisit when on-demand indexing lands.
export const MAX_LANGUAGES = 50;
export const MAX_REPOS = 500;

/** `size: 0` = aggregations only, no hits. Pure, so it is unit-tested without a server. */
export function buildFacetsQuery() {
  return {
    size: 0,
    track_total_hits: false,
    aggs: {
      languages: { terms: { field: "language", size: MAX_LANGUAGES } },
      repos: { terms: { field: "repo", size: MAX_REPOS } },
    },
  };
}

interface Buckets {
  buckets: Array<{ key: string; doc_count: number }>;
}
interface FacetsResponse {
  aggregations?: { languages?: Buckets; repos?: Buckets };
}

function values(agg: Buckets | undefined): FacetValue[] {
  // A chunk from a file without an extension has language "": nothing a user could pick.
  return (agg?.buckets ?? [])
    .filter((b) => b.key !== "")
    .map((b) => ({ value: b.key, count: b.doc_count }));
}

export function mapFacets(body: FacetsResponse): Facets {
  return { languages: values(body.aggregations?.languages), repos: values(body.aggregations?.repos) };
}

export class OpenSearchFacetSource implements FacetSource {
  private readonly endpoint: OpenSearchEndpoint;

  constructor(
    host: string,
    private readonly index: string,
    /** Injectable so tests never touch the network. */
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.endpoint = openSearchEndpoint(host);
  }

  async facets(): Promise<Facets> {
    return mapFacets(
      await postSearch<FacetsResponse>(this.endpoint, this.index, buildFacetsQuery(), this.fetchFn, FacetsError),
    );
  }
}
