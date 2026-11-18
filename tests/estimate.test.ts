import { describe, expect, it } from "vitest";
import { experimentCost, imageCallCost } from "../src/pipeline/estimate";
import { M1SettingsSchema } from "../src/settings/schema";

const s = M1SettingsSchema.parse({});
const prices = { a: { inputPerM: 2, outputImagePerM: 120, outputTextPerM: 12 }, b: { inputPerM: 0.5, outputImagePerM: 60, outputTextPerM: 3 } };

describe("cost estimates", () => {
  it("prices an image call from the token assumptions in Settings, by size", () => {
    expect(imageCallCost(prices, s.models.estimate, "a", "1K")).toBeCloseTo((1500 * 2 + 1120 * 120) / 1e6, 10);
    expect(imageCallCost(prices, s.models.estimate, "a", "4K")).toBeCloseTo((1500 * 2 + 2000 * 120) / 1e6, 10);
    expect(imageCallCost(prices, { ...s.models.estimate, outputTokens4K: 4000 }, "a", "4K")).toBeCloseTo((1500 * 2 + 4000 * 120) / 1e6, 10);
    expect(imageCallCost(prices, s.models.estimate, "missing", "1K")).toBeNull();
  });

  it("matches the old M1 estimate with the default settings, and names unpriced models", () => {
    const old = ((1500 * 2 + 1120 * 120) / 1e6 + (1500 * 0.5 + 1120 * 60) / 1e6) * 3 * 2 * 1.25;
    const r = experimentCost(prices, s.models.estimate, ["a", "b", "nope"], 3, 2);
    expect(r.usd).toBeCloseTo(old, 10);
    expect(r.unpriced).toEqual(["nope"]);
  });
});
