import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { isolateMaskedCrop } from "../src/pipeline/maskops";

describe("isolateMaskedCrop", () => {
  it("keeps the zone and a margin around it, and greys out everything else in the crop", async () => {
    const W = 60, H = 40;
    // A page of pure red; the mask is a 10x10 square at (20,10).
    const page = await sharp({ create: { width: W, height: H, channels: 3, background: { r: 255, g: 0, b: 0 } } }).png().toBuffer();
    const bin = new Uint8Array(W * H);
    for (let y = 10; y < 20; y++) for (let x = 20; x < 30; x++) bin[y * W + x] = 1;
    const box = { left: 10, top: 5, width: 40, height: 30 };
    const out = await isolateMaskedCrop(page, bin, W, box, 3);
    const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([40, 30]);
    const at = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
    // Inside the mask (page 25,15 -> crop 15,10) and within the 3 px reach (page 32,15 -> crop 22,10): untouched.
    expect(at(15, 10)).toEqual([255, 0, 0]);
    expect(at(22, 10)).toEqual([255, 0, 0]);
    // Beyond the reach (page 34,15 -> crop 24,10) and in a far corner: grey.
    expect(at(24, 10)).toEqual([128, 128, 128]);
    expect(at(0, 0)).toEqual([128, 128, 128]);
  });
});
