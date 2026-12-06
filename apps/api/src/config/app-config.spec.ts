import { ConfigError, loadConfig } from "./app-config";

describe("loadConfig", () => {
  it("uses local-dev defaults when env is empty", () => {
    expect(loadConfig({})).toEqual({
      port: 3001,
      opensearchHost: "http://localhost:9200",
      opensearchIndex: "code_chunks",
      postgresDsn: "postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch",
      redisUrl: "redis://localhost:6379",
    });
  });

  it("allows overriding the index name", () => {
    expect(loadConfig({ OPENSEARCH_INDEX: "scratch" }).opensearchIndex).toBe("scratch");
  });

  it("reads overrides from env", () => {
    const cfg = loadConfig({
      PORT: "8080",
      OPENSEARCH_HOST: "https://search.example:9200",
      POSTGRES_DSN: "postgres://u:p@db:5432/x",
      REDIS_URL: "rediss://cache:6380",
    });
    expect(cfg.port).toBe(8080);
    expect(cfg.opensearchHost).toBe("https://search.example:9200");
    expect(cfg.postgresDsn).toBe("postgres://u:p@db:5432/x");
    expect(cfg.redisUrl).toBe("rediss://cache:6380");
  });

  it("treats blank values as unset", () => {
    expect(loadConfig({ PORT: "  " }).port).toBe(3001);
  });

  it.each(["0", "70000", "abc", "30.5"])("rejects invalid PORT %s", (port) => {
    expect(() => loadConfig({ PORT: port })).toThrow(ConfigError);
  });

  it("rejects a malformed URL", () => {
    expect(() => loadConfig({ OPENSEARCH_HOST: "not a url" })).toThrow(/OPENSEARCH_HOST/);
  });

  it("rejects the wrong scheme", () => {
    expect(() => loadConfig({ REDIS_URL: "http://cache:6379" })).toThrow(/REDIS_URL must use/);
    expect(() => loadConfig({ POSTGRES_DSN: "mysql://db" })).toThrow(/POSTGRES_DSN/);
  });
});
