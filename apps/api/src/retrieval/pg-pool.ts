import { Logger } from "@nestjs/common";
import { Pool } from "pg";

const DB_TIMEOUT_MS = 5000;

/**
 * The api's Postgres pool. Connects lazily on the first query, so booting never
 * needs Postgres up.
 *
 * The "error" listener is what keeps the api alive when the server closes an *idle*
 * connection (a restart, a failover, a hosted database going to sleep). pg reports
 * that as an "error" event on the pool, and Node ends the process on an "error" event
 * nobody listens to. Logging is enough: the pool has already dropped the connection
 * and the next query opens a new one. A connection lost *during* a query rejects that
 * query instead, which the retriever handles.
 */
export function createPool(dsn: string, logger: Pick<Logger, "warn"> = new Logger("Postgres")): Pool {
  const pool = new Pool({
    connectionString: dsn,
    max: 10,
    connectionTimeoutMillis: DB_TIMEOUT_MS,
    statement_timeout: DB_TIMEOUT_MS,
  });
  pool.on("error", (err) => logger.warn(`idle connection closed by the server: ${err.message}`));
  return pool;
}
