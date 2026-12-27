import { createPool } from "./pg-pool";

describe("createPool", () => {
  it("logs a lost idle connection instead of ending the process", async () => {
    const warn = jest.fn();
    const pool = createPool("postgresql://u:p@localhost:1/x", { warn }); // lazy: nothing connects
    // An "error" event without a listener throws; in a running api that ends the process.
    pool.emit("error", new Error("terminating connection due to administrator command"), {} as never);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/terminating connection/));
    await pool.end();
  });
});
