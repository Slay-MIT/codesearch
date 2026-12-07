import "reflect-metadata";
import { INestApplication } from "@nestjs/common";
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

  it("returns 503 and names the failing dependency", async () => {
    checks.push({ name: "opensearch", run: async () => undefined });
    checks.push({
      name: "postgres",
      run: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    const res = await request(app.getHttpServer()).get("/ready").expect(503);
    expect(res.body.ready).toBe(false);
    expect(res.body.checks).toEqual([
      expect.objectContaining({ name: "opensearch", ok: true }),
      expect.objectContaining({ name: "postgres", ok: false, error: "ECONNREFUSED" }),
    ]);
  });

  it("leaves /health (liveness) at 200 while /ready is 503", async () => {
    checks.push({ name: "postgres", run: () => Promise.reject(new Error("down")) });
    await request(app.getHttpServer()).get("/ready").expect(503);
    await request(app.getHttpServer()).get("/health").expect(200);
  });
});
