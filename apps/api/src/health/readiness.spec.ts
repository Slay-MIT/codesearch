import { QueryEmbedder } from "../retrieval/types";
import {
  ReadinessCheck,
  ReadinessService,
  embeddingModelCheck,
  opensearchCheck,
  postgresCheck,
} from "./readiness";

const ok = (name: string): ReadinessCheck => ({ name, run: async () => undefined });
const failing = (name: string, message: string): ReadinessCheck => ({
  name,
  run: async () => {
    throw new Error(message);
  },
});
const hanging = (name: string): ReadinessCheck => ({ name, run: () => new Promise<void>(() => undefined) });

describe("ReadinessService", () => {
  it("is ready when every check passes", async () => {
    const report = await new ReadinessService([ok("a"), ok("b")]).check();
    expect(report.ready).toBe(true);
    expect(report.checks.map((c) => [c.name, c.ok])).toEqual([["a", true], ["b", true]]);
  });

  it("is not ready if any check fails, and still reports the ones that passed", async () => {
    const report = await new ReadinessService([ok("a"), failing("b", "connection refused")]).check();
    expect(report.ready).toBe(false);
    expect(report.checks[0]).toMatchObject({ name: "a", ok: true });
    expect(report.checks[1]).toMatchObject({ name: "b", ok: false, error: "connection refused" });
  });

  it("reports a hung check as timed out instead of hanging the probe", async () => {
    const report = await new ReadinessService([hanging("slow"), ok("fast")], 20).check();
    expect(report.ready).toBe(false);
    expect(report.checks[0]).toMatchObject({ name: "slow", ok: false });
    expect(report.checks[0].error).toMatch(/timed out after 20 ms/);
    expect(report.checks[1].ok).toBe(true);
  });

  it("runs the checks concurrently, not one after another", async () => {
    const sleep = (name: string): ReadinessCheck => ({
      name,
      run: () => new Promise((resolve) => setTimeout(resolve, 80)),
    });
    const started = Date.now();
    await new ReadinessService([sleep("a"), sleep("b"), sleep("c")]).check();
    expect(Date.now() - started).toBeLessThan(200); // sequential would be >= 240
  });

  it("copes with a check that throws a non-Error", async () => {
    const weird: ReadinessCheck = { name: "w", run: () => Promise.reject("boom") };
    const report = await new ReadinessService([weird]).check();
    expect(report.checks[0]).toMatchObject({ ok: false, error: "boom" });
  });
});

describe("opensearchCheck", () => {
  const respond = (status: number) =>
    jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(async () => new Response("{}", { status }));

  it("passes when the index answers _count", async () => {
    const fetchFn = respond(200);
    await opensearchCheck("http://os:9200/", "code_chunks", fetchFn).run();
    expect(fetchFn.mock.calls[0][0]).toBe("http://os:9200/code_chunks/_count");
  });

  it("fails with the status when the index is missing", async () => {
    await expect(opensearchCheck("http://os:9200", "nope", respond(404)).run()).rejects.toThrow(
      /index "nope" returned HTTP 404/,
    );
  });

  it("fails when the cluster is unreachable", async () => {
    const down = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(opensearchCheck("http://os:9200", "i", down).run()).rejects.toThrow("fetch failed");
  });
});

describe("postgresCheck", () => {
  it("runs a trivial query", async () => {
    const query = jest.fn(async () => ({ rows: [] }));
    await postgresCheck({ query } as never).run();
    expect(query).toHaveBeenCalledWith("SELECT 1");
  });

  it("propagates a connection error", async () => {
    const query = jest.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    await expect(postgresCheck({ query } as never).run()).rejects.toThrow("ECONNREFUSED");
  });
});

describe("embeddingModelCheck", () => {
  it("warms the model once, then skips inference on later probes", async () => {
    const embed = jest.fn(async () => [0]);
    const check = embeddingModelCheck({ embed } as QueryEmbedder);
    await check.run();
    await check.run();
    await check.run();
    expect(embed).toHaveBeenCalledTimes(1);
  });

  it("does not remember a failed load, so a later probe can recover", async () => {
    const embed = jest
      .fn<Promise<number[]>, [string]>()
      .mockRejectedValueOnce(new Error("download failed"))
      .mockResolvedValue([0]);
    const check = embeddingModelCheck({ embed } as QueryEmbedder);
    await expect(check.run()).rejects.toThrow("download failed");
    await check.run();
    await check.run();
    expect(embed).toHaveBeenCalledTimes(2); // the failure, then one success; third probe skipped
  });
});
