import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { embedHeads, findHeads } from "../src/pipeline/sidecar";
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
    expect(seen?.get("face_point_y")).toBe("0.65");
    expect(seen?.get("contain_max")).toBe("0.7");
    // Close-up heads: the page is also looked at zoomed out, three times smaller in the frame; 1 turns that off.
    expect(seen?.get("pad_scales")).toBe("1,3");
    await findHeads(MaskingSchema.parse({ headPadScale: 1 }), Buffer.from("x"), fake);
    expect(seen?.get("pad_scales")).toBe("1");
    expect(out.heads).toHaveLength(1); // the entry without a mask is skipped
    const grown = out.heads[0]!.mask.reduce((a, v) => a + v, 0);
    expect(grown).toBeGreaterThan(100); // original 10x10 grew by ~2px
    expect(out.heads[0]!.mask[20 * W + 20]).toBe(1);
  });

  it("sends each head mask as its own PNG file part, so 4K pages stay under the sidecar's 1 MB field cap", async () => {
    // Two full-size masks of a 4096 × 1842 spread with noise: as one base64 text field these exceed 1 MB.
    const W = 4096, H = 1842;
    const noisy = () => { const d = new Uint8Array(W * H); for (let k = 0; k < d.length; k += 7) d[k] = (k * 2654435761) % 3 === 0 ? 1 : 0; return { data: d, width: W, height: H }; };
    let seen: FormData | undefined;
    const fake = (async (_url: string, init: RequestInit) => { seen = init.body as FormData; return new Response(JSON.stringify({ embeddings: [[1], [2]] })); }) as unknown as typeof fetch;
    const out = await embedHeads(MaskingSchema.parse({}), Buffer.from("x"), [[0, 0, 10, 10], [20, 20, 30, 30]], [noisy(), noisy()], fake);
    expect(out).toEqual([[1], [2]]);
    expect(seen?.get("masks")).toBeNull();
    const parts = seen?.getAll("mask") as File[];
    expect(parts.map((f) => [f.name, f.type])).toEqual([["mask-0.png", "image/png"], ["mask-1.png", "image/png"]]);
    expect(parts.reduce((a, f) => a + f.size, 0) * 4 / 3).toBeGreaterThan(1024 * 1024);
    const meta = await sharp(Buffer.from(await parts[0]!.arrayBuffer())).metadata();
    expect([meta.width, meta.height]).toEqual([W, H]);
  });
});
