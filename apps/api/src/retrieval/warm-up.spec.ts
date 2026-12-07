import { warmUpEmbedder } from "./warm-up";

describe("warmUpEmbedder", () => {
  it("embeds once so the model is loaded before the first search", async () => {
    const embed = jest.fn().mockResolvedValue([0]);
    const log = jest.fn();
    expect(await warmUpEmbedder({ embed }, log)).toBe(true);
    expect(embed).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/ready \(\d+ ms\)/));
  });

  it("never rejects: a missing model is logged, not a crash at boot", async () => {
    const embed = jest.fn().mockRejectedValue(new Error("model files not found"));
    const log = jest.fn();
    await expect(warmUpEmbedder({ embed }, log)).resolves.toBe(false);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("model files not found"));
  });
});
