import { EmbeddingError, QueryEmbedder } from "./types";

/**
 * ONNX export of sentence-transformers/all-MiniLM-L6-v2, the model the
 * ingestion worker embeds chunks with. Must stay in lock-step with
 * `services/ingestion-worker/src/embedder.py` (and the pgvector column dim).
 */
export const EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";
export const EMBEDDING_DIM = 384;
/**
 * fp32, NOT the smaller q8 build: measured against the Python vectors, fp32
 * gives cosine 1.000000 while q8 drops to ~0.986, worst on code identifiers
 * like `RateLimiter`. test/embedding-parity.integration-spec.ts enforces this.
 */
export const EMBEDDING_DTYPE = "fp32";
/**
 * One thread per embedding. By default the runtime starts one per CPU core of the *host*,
 * and they busy-wait: in a container limited to a fraction of those cores they use up the
 * CPU quota by themselves. Measured on a 24-core machine, p50 of a whole search: 598 -> 20 ms
 * with 1 CPU, 5.6 -> 0.3 s with 0.1 CPU. Without a limit it costs 0.3 ms on a short query.
 */
const EMBEDDING_THREADS = 1;

interface Tensor {
  data: ArrayLike<number>;
  dims: number[];
}
export type Extractor = (
  text: string,
  options: { pooling: "mean"; normalize: boolean },
) => Promise<Tensor>;
export type ExtractorLoader = () => Promise<Extractor>;

/** Loads the real model (downloads ~90 MB to the HF cache on first use). */
export async function loadExtractor(): Promise<Extractor> {
  // Loaded lazily: onnxruntime is only loaded when an embedding is actually
  // needed, so unit tests and the rest of the app never pay for it.
  // `require`, not `import()`: under `module: node16` TypeScript keeps `import()`
  // as a native ES-module import, which Jest cannot run (it needs
  // --experimental-vm-modules). `require` loads the package's CommonJS build in
  // Jest and in production alike, so the parity test checks exactly what ships.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pipeline } = require("@huggingface/transformers") as typeof import(
    "@huggingface/transformers",
    { with: { "resolution-mode": "import" } }
  );
  const extract = await pipeline("feature-extraction", EMBEDDING_MODEL, {
    dtype: EMBEDDING_DTYPE,
    session_options: { intraOpNumThreads: EMBEDDING_THREADS },
  });
  return extract as unknown as Extractor;
}

export class TransformersQueryEmbedder implements QueryEmbedder {
  private extractor: Promise<Extractor> | null = null;

  /** `load` is injectable so tests never download a model. */
  constructor(private readonly load: ExtractorLoader = loadExtractor) {}

  async embed(text: string): Promise<number[]> {
    let extract: Extractor;
    try {
      extract = await this.getExtractor();
    } catch (err) {
      throw new EmbeddingError(`could not load embedding model ${EMBEDDING_MODEL}: ${String(err)}`);
    }

    let out: Tensor;
    try {
      // mean pooling + L2 normalise = what sentence-transformers does for this model.
      out = await extract(text, { pooling: "mean", normalize: true });
    } catch (err) {
      throw new EmbeddingError(`embedding failed: ${String(err)}`);
    }
    const vector = Array.from(out.data);
    if (vector.length !== EMBEDDING_DIM) {
      throw new EmbeddingError(`expected ${EMBEDDING_DIM}-dim embedding, got ${vector.length}`);
    }
    return vector;
  }

  /**
   * Memoises the *promise*, not the result, so concurrent first queries share
   * one model load instead of racing N downloads. A failed load is forgotten so
   * a transient network error doesn't poison the process until restart.
   */
  private getExtractor(): Promise<Extractor> {
    if (!this.extractor) {
      this.extractor = this.load().catch((err: unknown) => {
        this.extractor = null;
        throw err;
      });
    }
    return this.extractor;
  }
}
