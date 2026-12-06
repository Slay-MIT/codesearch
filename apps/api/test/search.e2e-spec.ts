import "reflect-metadata";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { LEXICAL_RETRIEVER, LexicalHit, LexicalSearchError } from "../src/retrieval/types";

const HIT: LexicalHit = {
  chunkId: "c1", bm25: 3.2, repo: "psf/requests", path: "a.py", language: "py",
  startLine: 1, endLine: 5, content: "x", stars: 10, pushedAt: null,
};

/** HTTP-level tests of GET /search/lexical with a fake retriever (no OpenSearch needed). */
describe("GET /search/lexical", () => {
  let app: INestApplication;
  const search = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LEXICAL_RETRIEVER)
      .useValue({ search })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => search.mockReset());

  it("returns results and passes parsed params to the retriever", async () => {
    search.mockResolvedValue([HIT]);
    const res = await request(app.getHttpServer())
      .get("/search/lexical")
      .query({ q: "session", language: "py", repo: "psf/requests", limit: "3" })
      .expect(200);
    expect(res.body).toEqual({ query: "session", count: 1, results: [HIT] });
    expect(search).toHaveBeenCalledWith("session", { language: "py", repo: "psf/requests" }, 3);
  });

  it("400 with a clear message when q is missing", async () => {
    const res = await request(app.getHttpServer()).get("/search/lexical").expect(400);
    expect(res.body.message).toMatch(/q is required/);
    expect(search).not.toHaveBeenCalled();
  });

  it("400 on a bad limit", async () => {
    await request(app.getHttpServer()).get("/search/lexical").query({ q: "x", limit: "9999" }).expect(400);
  });

  it("502 when OpenSearch is unreachable (upstream failure, not a client error)", async () => {
    search.mockRejectedValue(new LexicalSearchError("OpenSearch unreachable"));
    const res = await request(app.getHttpServer()).get("/search/lexical").query({ q: "x" }).expect(502);
    expect(res.body.message).toMatch(/unreachable/);
  });

  it("500 for unexpected errors (bugs must not be disguised as upstream failures)", async () => {
    search.mockRejectedValue(new TypeError("boom"));
    await request(app.getHttpServer()).get("/search/lexical").query({ q: "x" }).expect(500);
  });

  it("returns an empty list, not an error, when nothing matches", async () => {
    search.mockResolvedValue([]);
    const res = await request(app.getHttpServer()).get("/search/lexical").query({ q: "zzz" }).expect(200);
    expect(res.body).toEqual({ query: "zzz", count: 0, results: [] });
  });
});
