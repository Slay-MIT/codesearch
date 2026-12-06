import { EMBEDDING_DIM, Extractor, TransformersQueryEmbedder } from "./transformers-query-embedder";
import { EmbeddingError } from "./types";

const unit = (dim = EMBEDDING_DIM) => new Float32Array(dim).fill(1 / Math.sqrt(dim));

function fakeExtractor(dim = EMBEDDING_DIM) {
  return jest.fn<ReturnType<Extractor>, Parameters<Extractor>>(async () => ({ data: unit(dim), dims: [1, dim] }));
}

describe("TransformersQueryEmbedder", () => {
  it("returns a plain number[] using mean pooling + normalisation (what sentence-transformers does)", async () => {
    const extract = fakeExtractor();
    const e = new TransformersQueryEmbedder(async () => extract);
    const v = await e.embed("rate limiter");

    expect(Array.isArray(v)).toBe(true);
    expect(v).toHaveLength(EMBEDDING_DIM);
    expect(extract).toHaveBeenCalledWith("rate limiter", { pooling: "mean", normalize: true });
  });

  it("loads the model once, even for concurrent first queries", async () => {
    const load = jest.fn(async () => fakeExtractor());
    const e = new TransformersQueryEmbedder(load);
    await Promise.all([e.embed("a"), e.embed("b"), e.embed("c")]);
    await e.embed("d");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("wraps a failed load in EmbeddingError and retries the load on the next query", async () => {
    const load = jest
      .fn<Promise<Extractor>, []>()
      .mockRejectedValueOnce(new Error("ECONNRESET huggingface.co"))
      .mockResolvedValueOnce(fakeExtractor());
    const e = new TransformersQueryEmbedder(load);

    await expect(e.embed("x")).rejects.toThrow(EmbeddingError);
    await expect(e.embed("x")).resolves.toHaveLength(EMBEDDING_DIM); // not poisoned
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("wraps inference failures in EmbeddingError", async () => {
    const e = new TransformersQueryEmbedder(async () => async () => {
      throw new Error("onnx session crashed");
    });
    await expect(e.embed("x")).rejects.toThrow(/embedding failed.*onnx session crashed/);
  });

  it("rejects a vector of the wrong dimension (wrong model would silently break search)", async () => {
    const e = new TransformersQueryEmbedder(async () => fakeExtractor(768));
    await expect(e.embed("x")).rejects.toThrow(/expected 384-dim embedding, got 768/);
  });
});
