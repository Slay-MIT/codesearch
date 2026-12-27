import { createServer } from "node:http";
import { AddressInfo } from "node:net";
import { errorReason } from "./error-reason";

/** A port nothing listens on: taken from the OS, then given back. */
async function closedPort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

describe("errorReason", () => {
  // With the real fetch: its message alone is "fetch failed", which helps nobody.
  // "localhost" can be two addresses, and then Node leaves the inner message empty.
  it.each(["127.0.0.1", "localhost"])("says why a connection to %s failed", async (host) => {
    const err = await fetch(`http://${host}:${await closedPort()}`).catch((e: unknown) => e);
    expect(errorReason(err)).toMatch(/^fetch failed: .*ECONNREFUSED/);
  });

  it("is the plain message when there is no deeper cause", () => {
    expect(errorReason(new Error("timed out after 20 ms"))).toBe("timed out after 20 ms");
  });

  it.each([["boom", "boom"], [undefined, "undefined"], [null, "null"]])("copes with a thrown %s", (thrown, text) => {
    expect(errorReason(thrown)).toBe(text);
  });
});
