import "reflect-metadata";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import {
  EmbeddingError,
  LEXICAL_RETRIEVER,
  LexicalHit,
  LexicalSearchError,
  SEMANTIC_RETRIEVER,
  SemanticHit,
  SemanticSearchError,
} from "../src/retrieval/types";

const BASE = {
  chunkId: "c1", repo: "psf/requests", path: "a.py", language: "py",
  startLine: 1, endLine: 5, content: "x", stars: 10, pushedAt: null,
};
const LEX_HIT: LexicalHit = { ...BASE, bm25: 3.2 };
const SEM_HIT: SemanticHit = { ...BASE, similarity: 0.71 };

/** HTTP-level tests of the debug search endpoints with fake retrievers (no stores, no model). */
describe("search debug endpoints", () => {
  let app: INestApplication;
  const lexical = jest.fn();
  const semantic = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(LEXICAL_RETRIEVER)
      .useValue({ search: lexical })
      .overrideProvider(SEMANTIC_RETRIEVER)
      .useValue({ search: semantic })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    lexical.mockReset();
    semantic.mockReset();
  });

  describe("GET /search/lexical", () => {
    it("returns results and passes parsed params to the retriever", async () => {
      lexical.mockResolvedValue([LEX_HIT]);
      const res = await request(app.getHttpServer())
        .get("/search/lexical")
        .query({ q: "session", language: "py", repo: "psf/requests", limit: "3" })
        .expect(200);
      expect(res.body).toEqual({ query: "session", count: 1, results: [LEX_HIT] });
      expect(lexical).toHaveBeenCalledWith("session", { language: "py", repo: "psf/requests" }, 3);
    });

    it("400 with a clear message when q is missing", async () => {
      const res = await request(app.getHttpServer()).get("/search/lexical").expect(400);
      expect(res.body.message).toMatch(/q is required/);
      expect(lexical).not.toHaveBeenCalled();
    });

    it("400 on a bad limit", async () => {
      await request(app.getHttpServer()).get("/search/lexical").query({ q: "x", limit: "9999" }).expect(400);
    });

    it("502 when OpenSearch is unreachable (upstream failure, not a client error)", async () => {
      lexical.mockRejectedValue(new LexicalSearchError("OpenSearch unreachable"));
      const res = await request(app.getHttpServer()).get("/search/lexical").query({ q: "x" }).expect(502);
      expect(res.body.message).toMatch(/unreachable/);
    });

    it("500 for unexpected errors (bugs must not be disguised as upstream failures)", async () => {
      lexical.mockRejectedValue(new TypeError("boom"));
      await request(app.getHttpServer()).get("/search/lexical").query({ q: "x" }).expect(500);
    });

    it("returns an empty list, not an error, when nothing matches", async () => {
      lexical.mockResolvedValue([]);
      const res = await request(app.getHttpServer()).get("/search/lexical").query({ q: "zzz" }).expect(200);
      expect(res.body).toEqual({ query: "zzz", count: 0, results: [] });
    });
  });

  describe("GET /search/semantic", () => {
    it("returns results and passes parsed params to the semantic retriever only", async () => {
      semantic.mockResolvedValue([SEM_HIT]);
      const res = await request(app.getHttpServer())
        .get("/search/semantic")
        .query({ q: "retry with backoff", repo: "psf/requests", limit: "4" })
        .expect(200);
      expect(res.body).toEqual({ query: "retry with backoff", count: 1, results: [SEM_HIT] });
      expect(semantic).toHaveBeenCalledWith("retry with backoff", { repo: "psf/requests" }, 4);
      expect(lexical).not.toHaveBeenCalled();
    });

    it("validates params the same way (400)", async () => {
      await request(app.getHttpServer()).get("/search/semantic").expect(400);
      await request(app.getHttpServer()).get("/search/semantic").query({ q: "x", language: "a b" }).expect(400);
      expect(semantic).not.toHaveBeenCalled();
    });

    it.each([
      ["pgvector is down", new SemanticSearchError("pgvector query failed")],
      ["the model can't load", new EmbeddingError("could not load embedding model")],
    ])("502 when %s", async (_, err) => {
      semantic.mockRejectedValue(err);
      const res = await request(app.getHttpServer()).get("/search/semantic").query({ q: "x" }).expect(502);
      expect(res.body.message).toBe(err.message);
    });

    it("500 for unexpected errors", async () => {
      semantic.mockRejectedValue(new RangeError("expected 384-dim vector"));
      await request(app.getHttpServer()).get("/search/semantic").query({ q: "x" }).expect(500);
    });
  });
});
