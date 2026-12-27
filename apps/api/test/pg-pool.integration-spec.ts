import { Client } from "pg";
import { createPool } from "../src/retrieval/pg-pool";

/**
 * Runs the real pool against a LIVE Postgres. Only when RUN_INTEGRATION=1.
 * Writes nothing: it closes one connection, its own.
 */
const DSN = process.env.POSTGRES_DSN ?? "postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch";
const run = process.env.RUN_INTEGRATION === "1" ? describe : describe.skip;

run("createPool (live Postgres)", () => {
  it("survives the server closing an idle connection, and reconnects", async () => {
    const warn = jest.fn();
    const pool = createPool(DSN, { warn });
    const admin = new Client({ connectionString: DSN });
    await admin.connect();
    try {
      const before = (await pool.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
      // What a restart, a failover or a sleeping hosted database does to an idle connection.
      await admin.query("SELECT pg_terminate_backend($1)", [before]);
      while (pool.totalCount > 0) await new Promise((r) => setTimeout(r, 10));

      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/idle connection closed by the server/));
      const after = (await pool.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
      expect(after).not.toBe(before);
    } finally {
      await admin.end();
      await pool.end();
    }
  });
});
