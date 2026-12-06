import { BadRequestException } from "@nestjs/common";
import { MAX_LIMIT } from "../retrieval/opensearch-lexical.retriever";
import { SearchFilters } from "../retrieval/types";

export const DEFAULT_LIMIT = 10;
export const MAX_QUERY_LENGTH = 200;
// Filter values are matched exactly against keyword fields; restrict to the
// characters real repo names / languages use ("owner/name", "c++", "next.js").
const FILTER_VALUE = /^[A-Za-z0-9._/+#-]{1,100}$/;

export interface ParsedSearch {
  q: string;
  filters: SearchFilters;
  limit: number;
}

type Raw = Record<string, unknown>;

function single(raw: Raw, key: string): string | undefined {
  const v = raw[key];
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new BadRequestException(`${key} must be given once`);
  return v;
}

/** Validates untrusted query-string input. Throws 400 with a specific message. */
export function parseSearchParams(raw: Raw): ParsedSearch {
  const q = single(raw, "q")?.trim();
  if (!q) throw new BadRequestException("q is required");
  if (q.length > MAX_QUERY_LENGTH) {
    throw new BadRequestException(`q must be at most ${MAX_QUERY_LENGTH} characters`);
  }

  let limit = DEFAULT_LIMIT;
  const limitRaw = single(raw, "limit");
  if (limitRaw !== undefined) {
    limit = Number(limitRaw);
    if (!/^\d+$/.test(limitRaw) || limit < 1 || limit > MAX_LIMIT) {
      throw new BadRequestException(`limit must be an integer in 1-${MAX_LIMIT}`);
    }
  }

  const filters: SearchFilters = {};
  for (const key of ["language", "repo"] as const) {
    const v = single(raw, key);
    if (v === undefined || v === "") continue;
    if (!FILTER_VALUE.test(v)) throw new BadRequestException(`${key} has invalid characters`);
    filters[key] = v;
  }
  return { q, filters, limit };
}
