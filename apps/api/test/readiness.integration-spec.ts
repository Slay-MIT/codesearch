import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { opensearchCheck, postgresCheck } from "../src/health/readiness";

/**
 * Runs the real probes against LIVE OpenSearch + Postgres. Only when
 * RUN_INTEGRATION=1. Read-only: the "healthy" case needs an index, so it
 * creates and deletes a throwaway one (safe against your dev cluster).
 * The embedding-model check is covered by the parity spec, which loads the model.
 */
const HOST = process.env.OPENSEARCH_HOST ?? "http://localhost:9200";
const DSN = process.env.POSTGRES_DSN ?? "postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch";
const run = process.env.RUN_INTEGRATION === "1" ? describe : describe.skip;

run("readiness probes (live stores)", () => {
  const index = `code_chunks_ready_it_${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    const created = await fetch(`${HOST}/${index}`, { method: "PUT" });
    expect(created.ok).toBe(true);
  });
  afterAll(async () => {
    await fetch(`${HOST}/${index}`, { method: "DELETE" });
  });

  it("opensearch: passes for an existing index", async () => {
    await expect(opensearchCheck(HOST, index).run()).resolves.toBeUndefined();
  });

  it("opensearch: fails for a missing index (server up, index gone)", async () => {
    await expect(opensearchCheck(HOST, `${index}_missing`).run()).rejects.toThrow(/HTTP 404/);
  });

  it("opensearch: fails fast when nothing listens there", async () => {
    await expect(opensearchCheck("http://127.0.0.1:1", index).run()).rejects.toThrow();
  });

  it("postgres: passes against the live database", async () => {
    const pool = new Pool({ connectionString: DSN });
    try {
      await expect(postgresCheck(pool).run()).resolves.toBeUndefined();
    } finally {
      await pool.end();
    }
  });

  it("postgres: fails when the server is unreachable", async () => {
    const pool = new Pool({
      connectionString: "postgresql://x:y@127.0.0.1:1/z",
      connectionTimeoutMillis: 1000,
    });
    try {
      await expect(postgresCheck(pool).run()).rejects.toThrow();
    } finally {
      await pool.end();
    }
  });
});
