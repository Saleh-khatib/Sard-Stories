import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { composite } from "../src/pipeline/composite";
import { outsideMaskDiff } from "../src/pipeline/qa";
import { rgbToLab } from "../src/pipeline/skintone";
import { M1SettingsSchema } from "../src/settings/schema";

const settings = M1SettingsSchema.parse({});
const W = 200, H = 200;
const TAN: [number, number, number] = [205, 135, 90]; // the original character's warm skin
const PALE: [number, number, number] = [240, 200, 185]; // the new head, painted in daylight
const SKY: [number, number, number] = [235, 190, 120]; // golden background (also reads as skin)

async function scene() {
  const px = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = Math.floor(i / W);
    const c = (x - 100) ** 2 + (y - 100) ** 2 < 50 ** 2 ? TAN : SKY;
    px.set(c, i * 3);
  }
  return sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}
const mask = () => sharp(Buffer.from(`<svg width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="black"/><circle cx="100" cy="100" r="70" fill="white"/></svg>`)).png().toBuffer();
async function output() {
  const px = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = Math.floor(i / W);
    px.set((x - 100) ** 2 + (y - 100) ** 2 < 45 ** 2 ? PALE : SKY, i * 3);
  }
  return sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}
const box = { left: 0, top: 0, width: W, height: H, ratio: "1:1" } as never;
const at = async (png: Buffer, x: number, y: number) => {
  const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const o = (y * W + x) * 3;
  return [data[o]!, data[o + 1]!, data[o + 2]!] as [number, number, number];
};
const dE = (a: [number, number, number], b: [number, number, number]) => {
  const p = rgbToLab(...a), q = rgbToLab(...b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

describe("skin-tone match", () => {
  it("moves a pale new face towards the original skin, leaves the background and outside pixels alone", async () => {
    const [orig, m, out] = await Promise.all([scene(), mask(), output()]);
    const plain = await composite(orig, out, m, box, settings);
    const matched = await composite(orig, out, m, box, settings, { matchSkin: true });
    expect(plain.ok && matched.ok).toBe(true);
    if (!plain.ok || !matched.ok) return;
    expect(matched.skin?.shift).not.toBeNull();
    const before = await at(plain.image, 100, 100), after = await at(matched.image, 100, 100);
    expect(dE(after, TAN)).toBeLessThan(dE(before, TAN) / 2);
    // golden background inside the mask is unchanged by the skin match
    expect(dE(await at(matched.image, 100, 40), await at(plain.image, 100, 40))).toBeLessThan(1);
    const diff = await outsideMaskDiff(orig, matched.image, m, settings.masking.maskThreshold);
    expect(diff.identical).toBe(true);
  });

  it("is off without matchSkin or when Settings turn it off", async () => {
    const [orig, m, out] = await Promise.all([scene(), mask(), output()]);
    const off = M1SettingsSchema.parse({ masking: { skinToneMatch: false } });
    const a = await composite(orig, out, m, box, off, { matchSkin: true });
    const b = await composite(orig, out, m, box, settings);
    expect(a.ok && b.ok && a.skin === null && b.skin === null).toBe(true);
  });
});
