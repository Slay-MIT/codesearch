import type { Pool } from "pg";
import { errorReason } from "../common/error-reason";
import { openSearchEndpoint } from "../retrieval/opensearch-http";
import { QueryEmbedder } from "../retrieval/types";

/** One dependency the API needs before it can serve a search. */
export interface ReadinessCheck {
  name: string;
  /** Resolves if the dependency is usable, rejects (with a useful message) if not. */
  run(): Promise<void>;
}

export const READINESS_CHECKS = Symbol("READINESS_CHECKS");

/** A probe must answer fast: Kubernetes gives up on its own timer anyway. */
export const CHECK_TIMEOUT_MS = 5000;

export interface CheckResult {
  name: string;
  ok: boolean;
  ms: number;
  /** For the log only: it can name hosts and users, and `/ready` is public. */
  error?: string;
}

export interface ReadinessReport {
  ready: boolean;
  checks: CheckResult[];
}

/**
 * Runs every check in parallel and reports each outcome. One failing check
 * never hides the others: the report says exactly what is down.
 *
 * Each check gets its own timeout. A timeout only stops us *waiting*; it does not
 * cancel the work. That is deliberate for the model: a cold load can take longer
 * than the timeout, the probe reports "not ready" meanwhile, and the load carries
 * on (the embedder shares one in-flight promise), so a later probe finds it done.
 */
export class ReadinessService {
  constructor(
    private readonly checks: ReadinessCheck[],
    private readonly timeoutMs: number = CHECK_TIMEOUT_MS,
  ) {}

  async check(): Promise<ReadinessReport> {
    const checks = await Promise.all(this.checks.map((c) => this.runOne(c)));
    return { ready: checks.every((c) => c.ok), checks };
  }

  private async runOne(check: ReadinessCheck): Promise<CheckResult> {
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`timed out after ${this.timeoutMs} ms`)),
        this.timeoutMs,
      );
    });
    try {
      await Promise.race([check.run(), timeout]);
      return { name: check.name, ok: true, ms: Date.now() - started };
    } catch (err) {
      return { name: check.name, ok: false, ms: Date.now() - started, error: errorReason(err) };
    } finally {
      clearTimeout(timer); // otherwise a pending timer keeps the process (and Jest) alive
    }
  }
}

/**
 * The index must exist and be searchable, not just the server answering:
 * `_count` returns 404 for a missing index and 5xx for a red cluster, both of
 * which would make every lexical query fail.
 */
export function opensearchCheck(
  host: string,
  index: string,
  fetchFn: typeof fetch = fetch,
): ReadinessCheck {
  const endpoint = openSearchEndpoint(host);
  return {
    name: "opensearch",
    async run() {
      const url = `${endpoint.url}/${encodeURIComponent(index)}/_count`;
      const res = await fetchFn(url, {
        headers: endpoint.headers,
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`index "${index}" returned HTTP ${res.status}`);
    },
  };
}

export function postgresCheck(pool: Pick<Pool, "query">): ReadinessCheck {
  return {
    name: "postgres",
    async run() {
      await pool.query("SELECT 1");
    },
  };
}

/**
 * Warms the embedding model. Once it has loaded, later probes skip inference:
 * kubelet probes every few seconds and re-embedding each time would be waste.
 * A failure is not remembered, so a transient download error can recover.
 */
export function embeddingModelCheck(embedder: QueryEmbedder): ReadinessCheck {
  let warm = false;
  return {
    name: "embedding-model",
    async run() {
      if (warm) return;
      await embedder.embed("readiness warm-up");
      warm = true;
    },
  };
}
