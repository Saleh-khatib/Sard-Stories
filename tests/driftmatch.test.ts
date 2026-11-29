import { describe, expect, it } from "vitest";
import { matchDrift } from "../src/pipeline/driftmatch";

const S = { driftMatch: true, driftSigmaPx: 20, driftOutlier: 30, driftMaxShift: 30 };

describe("matchDrift", () => {
  it("takes the model's overall drift out inside the mask and never writes outside it", () => {
    const w = 120, h = 120, n = w * h;
    const orig = Buffer.alloc(n * 3, 150);
    const cm = new Uint8Array(n);
    for (let y = 40; y < 80; y++) for (let x = 40; x < 80; x++) cm[y * w + x] = 1;
    // The model drew everything 12 levels lighter, and a dark new head inside the mask.
    const out = Buffer.alloc(n * 3, 162);
    for (let y = 50; y < 70; y++) for (let x = 50; x < 70; x++) out.fill(40, (y * w + x) * 3, (y * w + x) * 3 + 3);
    const before = Buffer.from(out);
    const r = matchDrift(out, orig, 3, cm, w, h, S)!;
    expect(r.meanShift[0]).toBeCloseTo(-12, 0);
    expect(out[(45 * w + 45) * 3]).toBe(150); // background inside the mask back to the original's level
    expect(out[(60 * w + 60) * 3]).toBe(28); // the new head moves by the same drift
    for (let i = 0; i < n; i++) if (!cm[i]) expect(out[i * 3]).toBe(before[i * 3]);
  });
  it("ignores outside pixels the model redrew", () => {
    const w = 60, h = 60, n = w * h;
    const orig = Buffer.alloc(n * 3, 100);
    const out = Buffer.alloc(n * 3, 100);
    for (let i = 0; i < n / 2; i++) out.fill(220, i * 3, i * 3 + 3); // half redrawn, far beyond the outlier limit
    const cm = new Uint8Array(n); cm[30 * w + 30] = 1;
    const r = matchDrift(out, orig, 3, cm, w, h, S)!;
    expect(Math.abs(r.meanShift[0])).toBeLessThan(1);
  });
  it("is off when Settings turn it off", () => {
    expect(matchDrift(Buffer.alloc(3), Buffer.alloc(3), 3, new Uint8Array(1), 1, 1, { ...S, driftMatch: false })).toBeNull();
  });
});
