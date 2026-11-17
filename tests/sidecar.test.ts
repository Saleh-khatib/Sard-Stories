import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { findHeads } from "../src/pipeline/sidecar";
import { MaskingSchema } from "../src/settings/schema";

describe("sidecar client", () => {
  it("sends settings, decodes masks and grows them", async () => {
    const W = 40, H = 40;
    const mask = Buffer.alloc(W * H);
    for (let y = 15; y < 25; y++) for (let x = 15; x < 25; x++) mask[y * W + x] = 255;
    const maskPng = (await sharp(mask, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()).toString("base64");
    let seen: FormData | undefined;
    const fake = (async (_url: string, init: RequestInit) => {
      seen = init.body as FormData;
      return new Response(JSON.stringify({ width: W, height: H, heads: [{ box: [15, 15, 25, 25], score: 0.9, maskPng }, { box: [0, 0, 5, 5], score: 0.5, maskPng: null }] }));
    }) as unknown as typeof fetch;
    const settings = MaskingSchema.parse({ headGrowPct: 20, headScoreMin: 0.4 });
    const out = await findHeads(settings, Buffer.from("x"), fake);
    expect(seen?.get("score_min")).toBe("0.4");
    expect(out.heads).toHaveLength(1); // the entry without a mask is skipped
    const grown = out.heads[0]!.mask.reduce((a, v) => a + v, 0);
    expect(grown).toBeGreaterThan(100); // original 10x10 grew by ~2px
    expect(out.heads[0]!.mask[20 * W + 20]).toBe(1);
  });
});
