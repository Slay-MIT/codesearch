/**
 * Typed, validated runtime config. A pure function of the environment so it
 * is trivially unit-testable, and so a bad deploy fails at boot with a clear
 * message instead of at the first query.
 *
 * Defaults match infra/docker/docker-compose.yml for local dev.
 */
export interface AppConfig {
  port: number;
  opensearchHost: string;
  /** Index the ingestion worker writes to (tests use throwaway indices). */
  opensearchIndex: string;
  postgresDsn: string;
  redisUrl: string;
}

export const APP_CONFIG = Symbol("APP_CONFIG");

const DEFAULTS = {
  PORT: "3001",
  OPENSEARCH_HOST: "http://localhost:9200",
  OPENSEARCH_INDEX: "code_chunks",
  POSTGRES_DSN: "postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch",
  REDIS_URL: "redis://localhost:6379",
} as const;

export class ConfigError extends Error {}

function requireUrl(name: string, value: string, protocols: string[]): string {
  let url: URL;
  try {
    url = new URL(value);
    decodeURIComponent(url.username + url.password); // throws on a stray "%"
    // An unencoded "/" ends the host early ("p@ss/word@db" is host "ss"), leaving the real "@" behind.
    if ((url.pathname + url.search + url.hash).includes("@")) throw new Error("login cut in half");
  } catch {
    // Never echo the value: these URLs carry passwords, and boot errors end up in logs.
    throw new ConfigError(
      `${name} is not a valid URL (special characters in a password must be percent-encoded)`,
    );
  }
  if (!protocols.includes(url.protocol)) {
    throw new ConfigError(`${name} must use ${protocols.join(" or ")}, got "${url.protocol}"`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const get = (key: keyof typeof DEFAULTS) => env[key]?.trim() || DEFAULTS[key];

  const portRaw = get("PORT");
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError(`PORT must be an integer in 1-65535, got "${portRaw}"`);
  }

  return {
    port,
    opensearchHost: requireUrl("OPENSEARCH_HOST", get("OPENSEARCH_HOST"), ["http:", "https:"]),
    opensearchIndex: get("OPENSEARCH_INDEX"),
    postgresDsn: requireUrl("POSTGRES_DSN", get("POSTGRES_DSN"), ["postgresql:", "postgres:"]),
    redisUrl: requireUrl("REDIS_URL", get("REDIS_URL"), ["redis:", "rediss:"]),
  };
}
