import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { composite } from "../src/pipeline/composite";
import { detailInside, matchSharpness } from "../src/pipeline/sharpmatch";
import { M1SettingsSchema } from "../src/settings/schema";

const W = 96, H = 96;
const settings = M1SettingsSchema.parse({});

// A soft original (smooth gradient with gentle noise) and a crisp model output (fine checkerboard) of the same size.
function softRgb(): Buffer {
  const b = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = 120 + Math.round(30 * Math.sin(x / 9) + 20 * Math.cos(y / 11)) + ((x * 7 + y * 13) % 3);
    b.set([v, v - 20, v - 40], (y * W + x) * 3);
  }
  return b;
}
function crispRgb(): Buffer {
  const b = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = (x + y) % 2 ? 190 : 70; b.set([v, v - 20, v - 40], (y * W + x) * 3); }
  return b;
}
const square = () => { const m = new Uint8Array(W * H); for (let y = 24; y < 72; y++) for (let x = 24; x < 72; x++) m[y * W + x] = 1; return m; };

describe("matchSharpness", () => {
  it("softens a head much crisper than the original to the target, and leaves a matching one alone", async () => {
    const cm = square();
    const out = crispRgb();
    const r = await matchSharpness(out, softRgb(), 3, cm, W, H, settings.masking);
    expect(r.newDetail / r.origDetail).toBeGreaterThan(settings.masking.sharpnessMatchMaxRatio);
    expect(r.sigma).not.toBeNull();
    expect(r.ratioAfter).toBeLessThan(r.newDetail / r.origDetail);
    expect(r.ratioAfter).toBeLessThanOrEqual(settings.masking.sharpnessMatchTarget + 1e-6);
    expect(detailInside(out, 3, W, H, cm)).toBeCloseTo(r.ratioAfter * r.origDetail, 3);

    const same = softRgb();
    const r2 = await matchSharpness(same, softRgb(), 3, cm, W, H, settings.masking);
    expect(r2.sigma).toBeNull();
    expect(same.equals(softRgb())).toBe(true);
  });

  it("in composite: softens only inside the mask, outside pixels stay identical, and can be switched off", async () => {
    const original = await sharp(softRgb(), { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
    const model = await sharp(crispRgb(), { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
    const maskRaw = Buffer.from(square().map((v) => v * 255));
    const mask = await sharp(maskRaw, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
    const box = { left: 0, top: 0, width: W, height: H, ratio: "1:1" } as const;
    const off = { ...settings, masking: { ...settings.masking, skinToneMatch: false, seamColorMatch: false } };

    const on = await composite(original, model, mask, box as never, off, { matchSkin: true });
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    expect(on.sharp?.sigma).not.toBeNull();
    const a = await sharp(original).raw().toBuffer(), b = await sharp(on.image).raw().toBuffer();
    const cm = square();
    for (let i = 0; i < W * H; i++) if (!cm[i]) expect([b[i * 3], b[i * 3 + 1], b[i * 3 + 2]]).toEqual([a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]);

    const disabled = await composite(original, model, mask, box as never, { ...off, masking: { ...off.masking, sharpnessMatch: false } }, { matchSkin: true });
    expect(disabled.ok && disabled.sharp).toBeNull();
    const notCharacter = await composite(original, model, mask, box as never, off, {});
    expect(notCharacter.ok && notCharacter.sharp).toBeNull();
  });
});
