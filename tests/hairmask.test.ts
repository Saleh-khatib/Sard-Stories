import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { growHairMask, isLongHair } from "../src/pipeline/hairmask";
import { readMaskBinary } from "../src/pipeline/maskops";

const W = 200, H = 200;
const rect = (l: number, t: number, w: number, h: number) => {
  const px = Buffer.alloc(W * H);
  for (let y = t; y < t + h; y++) for (let x = l; x < l + w; x++) px[y * W + x] = 255;
  return sharp(px, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
};
const S = { longHairWords: ["long", "shoulder", "braid"], hairGrowDownPct: 70, hairGrowSidePct: 15, maskThreshold: 128, hairGrowPaperMaxStd: 6, hairGrowPaperDistance: 18 };

describe("isLongHair", () => {
  it("matches the Settings words, any case", () => {
    expect(isLongHair("long and curly", S.longHairWords)).toBe(true);
    expect(isLongHair("Shoulder-length, wavy", S.longHairWords)).toBe(true);
    expect(isLongHair("short, curly", S.longHairWords)).toBe(false);
    expect(isLongHair("oblong fringe", S.longHairWords)).toBe(false);
    expect(isLongHair(undefined, S.longHairWords)).toBe(false);
  });
});

describe("growHairMask", () => {
  it("grows below and beside the head, keeps the head, never covers another zone", async () => {
    const head = await rect(80, 40, 40, 40);
    const other = await rect(60, 85, 30, 30); // a hand on the shoulder
    const grown = await growHairMask(head, [other], S);
    expect(grown).not.toBeNull();
    const g = await readMaskBinary(grown!, 128);
    const o = await readMaskBinary(other, 128);
    const h = await readMaskBinary(head, 128);
    for (let i = 0; i < g.bin.length; i++) {
      if (h.bin[i]) expect(g.bin[i]).toBe(1);
      if (o.bin[i]) expect(g.bin[i]).toBe(0);
    }
    expect(g.bin[100 * W + 100]).toBe(1); // below the chin
    expect(g.bin[80 * W + 117]).toBe(1);
    expect(g.bin[(40 + 40 + 28 + 2) * W + 100]).toBe(0); // past 70 % of the height
    expect(g.bin[10 * W + 100]).toBe(0); // never above the head
  });
  it("is off at 0 %", async () => {
    expect(await growHairMask(await rect(80, 40, 40, 40), [], { ...S, hairGrowDownPct: 0 })).toBeNull();
  });
});

describe("growHairMask on a framed portrait", () => {
  it("never grows into the plain paper around the picture, nor onto a logo beyond it", async () => {
    // Grey paper page with a coloured square picture (40..160) and a black logo below it (95..105, 170..190).
    const px = Buffer.alloc(W * H * 3, 230);
    const paint = (l: number, t: number, w: number, h: number, c: number[]) => { for (let y = t; y < t + h; y++) for (let x = l; x < l + w; x++) px.set(c, (y * W + x) * 3); };
    paint(40, 40, 120, 120, [180, 60, 60]);
    paint(95, 170, 10, 20, [0, 0, 0]);
    const page = await sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
    const grown = await growHairMask(await rect(80, 60, 40, 80), [], { ...S, hairGrowDownPct: 80 }, page);
    const g = await readMaskBinary(grown!, 128);
    expect(g.bin[150 * W + 100]).toBe(1); // inside the picture, below the head
    expect(g.bin[165 * W + 100]).toBe(0); // paper
    expect(g.bin[175 * W + 100]).toBe(0); // the logo, past the paper
  });
});

describe("growHairMask keeps a framed zone inside its picture", () => {
  it("takes the paper margin out of the drawn zone too", async () => {
    const px = Buffer.alloc(W * H * 3, 230);
    for (let y = 40; y < 160; y++) for (let x = 40; x < 160; x++) px.set([180, 60, 60], (y * W + x) * 3);
    const page = await sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
    const grown = await growHairMask(await rect(80, 60, 40, 110), [], S, page); // the drawn zone hangs below the picture
    const g = await readMaskBinary(grown!, 128);
    expect(g.bin[150 * W + 100]).toBe(1);
    expect(g.bin[165 * W + 100]).toBe(0);
  });
});
