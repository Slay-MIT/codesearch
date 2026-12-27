import "reflect-metadata";
import { INestApplication, Logger } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { READINESS_CHECKS, ReadinessCheck } from "../src/health/readiness";

/** HTTP contract of GET /ready, with fake checks (no stores, no model). */
describe("GET /ready", () => {
  let app: INestApplication;
  const checks: ReadinessCheck[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(READINESS_CHECKS)
      .useValue(checks) // same array instance: tests mutate it per case
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    checks.length = 0;
  });

  it("returns 200 with the per-check report when everything is up", async () => {
    checks.push({ name: "opensearch", run: async () => undefined });
    const res = await request(app.getHttpServer()).get("/ready").expect(200);
    expect(res.body).toMatchObject({ ready: true, checks: [{ name: "opensearch", ok: true }] });
  });

  it("returns 503, names the failing dependency, and keeps the reason in the log", async () => {
    const warn = jest.spyOn(Logger.prototype, "warn").mockImplementation();
    checks.push({ name: "opensearch", run: async () => undefined });
    checks.push({
      name: "postgres",
      run: async () => {
        throw new Error('password authentication failed for user "neondb_owner"');
      },
    });
    const res = await request(app.getHttpServer()).get("/ready").expect(503);
    expect(res.body).toEqual({
      ready: false,
      checks: [
        { name: "opensearch", ok: true, ms: expect.any(Number) },
        { name: "postgres", ok: false, ms: expect.any(Number) },
      ],
    });
    expect(warn).toHaveBeenCalledWith('not ready, postgres: password authentication failed for user "neondb_owner"');
    warn.mockRestore();
  });

  it("leaves /health (liveness) at 200 while /ready is 503", async () => {
    checks.push({ name: "postgres", run: () => Promise.reject(new Error("down")) });
    await request(app.getHttpServer()).get("/ready").expect(503);
    await request(app.getHttpServer()).get("/health").expect(200);
  });
});
