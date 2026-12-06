import "reflect-metadata";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { APP_CONFIG, AppConfig } from "../src/config/app-config";

/** Boots the real AppModule over HTTP (no external services needed yet). */
describe("GET /health", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns 200 with status ok", async () => {
    const res = await request(app.getHttpServer()).get("/health").expect(200);
    expect(res.body).toMatchObject({ status: "ok", service: "api" });
    expect(typeof res.body.uptimeSeconds).toBe("number");
  });

  it("returns 404 for unknown routes", async () => {
    await request(app.getHttpServer()).get("/nope").expect(404);
  });

  it("exposes the validated config through DI", () => {
    const cfg = app.get<AppConfig>(APP_CONFIG);
    expect(cfg.port).toBeGreaterThan(0);
  });
});
