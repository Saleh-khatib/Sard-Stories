// One-off: place an outside tool's art-text result without showing the edit box. The result is scaled DOWN to the kit's
// crop (refused if it would need enlarging), its colours are matched to the original on the plain fabric around the
// text (per-channel gain + offset), and the mask keeps only the old and new glyphs (by colour) grown by GROW px,
// inside the kit's area. Writes <out>-fitted.png (crop-size result) and <out>-mask.png (page-size) for
// tmp-chatgpt-composite.ts / tmp-place-manual.ts (MASK=<out>-mask.png).
// usage: tmp-text-blend.ts PAGE_PNG KIT_DIR RESULT_PNG OUT_PREFIX red|green [GROW=12]
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const [pagePng, kit, resultPng, out, colour, growArg] = process.argv.slice(2) as [string, string, string, string, "red" | "green", string?];
const grow = Number(growArg ?? 12);
const box = JSON.parse(await readFile(join(kit, "info.json"), "utf8")).box as { left: number; top: number; width: number; height: number };
const { width: W = 0, height: H = 0 } = await sharp(pagePng).metadata();
const rm = await sharp(resultPng).metadata();
if ((rm.width ?? 0) < box.width || (rm.height ?? 0) < box.height) throw new Error(`result ${rm.width}x${rm.height} is smaller than the crop ${box.width}x${box.height}: it would need enlarging`);
const bw = box.width, bh = box.height, n = bw * bh;
const orig = await sharp(pagePng).extract(box).removeAlpha().raw().toBuffer();
const res = await sharp(resultPng).removeAlpha().resize(bw, bh, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
const area = await sharp(join(kit, "mask-full.png")).extractChannel(0).extract(box).raw().toBuffer();

const isGlyph = (b: Buffer, p: number) => {
  const r = b[p * 3]!, g = b[p * 3 + 1]!, bl = b[p * 3 + 2]!;
  return colour === "red" ? r > 110 && r - g > 55 && r - bl > 45 : g > 120 && g - r > 50 && g - bl > 40;
};
const glyph = Buffer.alloc(n);
for (let p = 0; p < n; p++) if (area[p]! > 127 && (isGlyph(orig, p) || isGlyph(res, p))) glyph[p] = 255;
// grow: blur + threshold (sharp's morphology works on black on this build, so blur it)
const grown = await sharp(glyph, { raw: { width: bw, height: bh, channels: 1 } }).blur(grow / 2).extractChannel(0).raw().toBuffer();
const mask = Buffer.alloc(n);
for (let p = 0; p < n; p++) if (grown[p]! > 8 && area[p]! > 127) mask[p] = 255;

// Colour match on a ring just outside the mask, where neither image has glyphs.
const ringB = await sharp(mask, { raw: { width: bw, height: bh, channels: 1 } }).blur(grow).extractChannel(0).raw().toBuffer();
const fit = [0, 1, 2].map((k) => {
  let sx = 0, sy = 0, sxx = 0, sxy = 0, c = 0;
  for (let p = 0; p < n; p++) {
    if (mask[p] || ringB[p]! < 4 || isGlyph(orig, p) || isGlyph(res, p)) continue;
    const x = res[p * 3 + k]!, y = orig[p * 3 + k]!;
    sx += x; sy += y; sxx += x * x; sxy += x * y; c++;
  }
  const a = c > 50 ? (c * sxy - sx * sy) / Math.max(1e-6, c * sxx - sx * sx) : 1;
  const gain = Math.min(1.3, Math.max(0.7, a));
  return { gain, off: c ? (sy - gain * sx) / c : 0, c };
});
const fixed = Buffer.from(res);
for (let p = 0; p < n; p++) for (let k = 0; k < 3; k++) fixed[p * 3 + k] = Math.max(0, Math.min(255, Math.round(res[p * 3 + k]! * fit[k]!.gain + fit[k]!.off)));
// SHADE=<sigma>: also move the result's broad light and shade onto the original's (glyph pixels left out of both
// low-pass images by normalised blurring), so a differently lit fabric shows no box at the mask edge.
if (process.env.SHADE) {
  const sigma = Number(process.env.SHADE);
  const w = Buffer.alloc(n);
  for (let p = 0; p < n; p++) w[p] = isGlyph(orig, p) || isGlyph(res, p) ? 0 : 255;
  const wGrow = await sharp(w, { raw: { width: bw, height: bh, channels: 1 } }).blur(6).extractChannel(0).raw().toBuffer();
  for (let p = 0; p < n; p++) w[p] = wGrow[p]! > 250 ? 255 : 0; // shrink the fabric weight away from glyph edges
  const low = async (img: Buffer) => {
    const prod = Buffer.alloc(n * 3);
    for (let p = 0; p < n; p++) for (let k = 0; k < 3; k++) prod[p * 3 + k] = w[p] ? img[p * 3 + k]! : 0;
    const a = await sharp(prod, { raw: { width: bw, height: bh, channels: 3 } }).blur(sigma).raw().toBuffer();
    const b = await sharp(w, { raw: { width: bw, height: bh, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer();
    return (p: number, k: number) => (b[p]! > 2 ? (a[p * 3 + k]! * 255) / b[p]! : img[p * 3 + k]!);
  };
  // The original's shading is read only OUTSIDE the edit area (inside it the old glyphs may not all be detected),
  // and the correction fades from full at the area's edge to none FADE px inside it.
  const lr = await low(fixed);
  const outW = Buffer.alloc(n);
  for (let p = 0; p < n; p++) outW[p] = area[p]! > 127 ? 0 : 255;
  const prod = Buffer.alloc(n * 3);
  for (let p = 0; p < n; p++) for (let k = 0; k < 3; k++) prod[p * 3 + k] = outW[p] ? orig[p * 3 + k]! : 0;
  const oa = await sharp(prod, { raw: { width: bw, height: bh, channels: 3 } }).blur(sigma).raw().toBuffer();
  const ob = await sharp(outW, { raw: { width: bw, height: bh, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer();
  const fade = Number(process.env.FADE ?? 80);
  const inB = await sharp(Buffer.from(outW.map((v) => 255 - v)), { raw: { width: bw, height: bh, channels: 1 } }).blur(fade / 2).extractChannel(0).raw().toBuffer();
  for (let p = 0; p < n; p++) {
    if (area[p]! <= 127 || ob[p]! < 3) continue;
    const f = Math.max(0, Math.min(1, (1 - inB[p]! / 255) * 2));
    if (!f) continue;
    for (let k = 0; k < 3; k++) fixed[p * 3 + k] = Math.max(0, Math.min(255, Math.round(fixed[p * 3 + k]! + f * ((oa[p * 3 + k]! * 255) / ob[p]! - lr(p, k)))));
  }
}
await sharp(fixed, { raw: { width: bw, height: bh, channels: 3 } }).png().toFile(`${out}-fitted.png`);
const page = Buffer.alloc(W * H);
for (let y = 0; y < bh; y++) mask.copy(page, (box.top + y) * W + box.left, y * bw, (y + 1) * bw);
await sharp(page, { raw: { width: W, height: H, channels: 1 } }).png().toFile(`${out}-mask.png`);
console.log(JSON.stringify({ out, maskPx: mask.reduce((s, v) => s + (v ? 1 : 0), 0), fit: fit.map((f) => ({ gain: +f.gain.toFixed(3), off: +f.off.toFixed(1), n: f.c })) }));
process.exit(0);
