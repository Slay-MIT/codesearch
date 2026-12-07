import { QueryEmbedder } from "./types";

/**
 * Loads the embedding model now instead of during the first user's search (which would wait
 * ~1-2 s, or ~90 MB of download on a fresh machine). Meant to be fired and forgotten after
 * the server starts listening: it never rejects, so a missing model cannot crash the api
 * (`/ready` reports it, and searches degrade to keyword-only).
 */
export async function warmUpEmbedder(
  embedder: QueryEmbedder,
  log: (message: string) => void = console.log,
): Promise<boolean> {
  const started = Date.now();
  try {
    await embedder.embed("warm-up");
  } catch (err) {
    log(`embedding model warm-up failed (semantic search will retry on first query): ${String(err)}`);
    return false;
  }
  log(`embedding model ready (${Date.now() - started} ms)`);
  return true;
}
