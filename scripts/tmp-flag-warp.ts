// Photoshop-style flag swap (no model): find the waving flag's top and bottom edge in each column, map a real flag
// image onto it (u along the flag, v between the edges), shade it with the old flag's light, blend in the scene's
// haze and softness, and composite through the flag mask. Pixels outside the mask stay byte-identical (checked).
// usage: tmp-flag-warp.ts PAGE_PNG FLAG_PNG OUT_PREFIX x0,y0,x1,y1 [poleX]
//   the box must hold only the flag and sky (plus the pole left of poleX, which is kept).
import sharp from "sharp";
import { writeFileSync } from "node:fs";

const [pagePath, flagPath, out, boxArg, poleArg] = process.argv.slice(2) as [string, string, string, string, string?];
const [x0, y0, x1, y1] = boxArg.split(",").map(Number) as [number, number, number, number];
const { data: page, info } = await sharp(pagePath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
const at = (x: number, y: number) => (y * W + x) * 3;
const lum = (i: number) => 0.299 * page[i]! + 0.587 * page[i + 1]! + 0.114 * page[i + 2]!;

// Sky colour: median of the box's top row.
const top: number[][] = [];
for (let x = x0; x <= x1; x++) { const i = at(x, y0); top.push([page[i]!, page[i + 1]!, page[i + 2]!]); }
const med = (k: number) => top.map((p) => p[k]!).sort((a, b) => a - b)[top.length >> 1]!;
const sky = [med(0), med(1), med(2)];
const skyL = 0.299 * sky[0]! + 0.587 * sky[1]! + 0.114 * sky[2]!;
const isFlag = (i: number) => lum(i) < skyL - 45 || page[i]! - page[i + 2]! > 60; // dark stripes or the red

// Per column: first and last flag pixel.
const poleX = poleArg ? Number(poleArg) : x0;
const cols: { x: number; t: number; b: number }[] = [];
for (let x = Math.max(x0, poleX); x <= x1; x++) {
  let t = -1, b = -1;
  for (let y = y0; y <= y1; y++) if (isFlag(at(x, y))) { if (t < 0) t = y; b = y; }
  if (t >= 0 && b - t > 20) cols.push({ x, t, b });
}
if (cols.length < 20) throw new Error("flag not found");
// Smooth the edges (moving median) so the warp follows the wave, not the noise.
const sm = (k: "t" | "b") => cols.map((_, i) => { const w = cols.slice(Math.max(0, i - 6), i + 7).map((c) => c[k]).sort((a, b) => a - b); return w[w.length >> 1]!; });
const T = sm("t"), B = sm("b");
const fx0 = cols[0]!.x, fx1 = cols[cols.length - 1]!.x;

// Haze: how far the old flag's darkest stripe is lifted toward the sky (its true colour is near black).
const darks: number[] = [];
for (const c of cols) for (let y = c.t; y <= c.b; y++) darks.push(lum(at(c.x, y)));
darks.sort((a, b) => a - b);
const darkL = darks[Math.floor(darks.length * 0.05)]!;
const haze = process.env.HAZE ? Number(process.env.HAZE) : Math.min(0.6, Math.max(0, (darkL - 20) / (skyL - 20)));

// Light: a smooth version of the old flag's luminance relative to its own column mean, from the wave (edge slope).
const { data: flag, info: fi } = await sharp(flagPath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const fw = fi.width, fh = fi.height;
const sample = (u: number, v: number) => { // bilinear
  const fxp = Math.min(fw - 1.001, Math.max(0, u * (fw - 1))), fyp = Math.min(fh - 1.001, Math.max(0, v * (fh - 1)));
  const ix = Math.floor(fxp), iy = Math.floor(fyp), ax = fxp - ix, ay = fyp - iy;
  const p = (xx: number, yy: number, k: number) => flag[(yy * fw + xx) * 3 + k]!;
  return [0, 1, 2].map((k) => p(ix, iy, k) * (1 - ax) * (1 - ay) + p(ix + 1, iy, k) * ax * (1 - ay) + p(ix, iy + 1, k) * (1 - ax) * ay + p(ix + 1, iy + 1, k) * ax * ay);
};

const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
const layer = Buffer.alloc(bw * bh * 3), alpha = Buffer.alloc(bw * bh);
for (const [ci, c] of cols.entries()) {
  const t = T[ci]!, b = B[ci]!;
  const slope = ci > 0 ? (T[ci]! - T[ci - 1]!) : 0;
  const k0 = Number(process.env.SHADE ?? 0.06); const shade = 1 - Math.max(-0.22, Math.min(0.22, slope * k0)); // edges rising toward the viewer read lighter
  const u = (c.x - fx0) / Math.max(1, fx1 - fx0);
  for (let y = t - 1; y <= b + 1; y++) {
    const v = (y - t) / Math.max(1, b - t);
    const [r, g, bl] = sample(u, Math.min(1, Math.max(0, v)));
    const k = ((y - y0) * bw + (c.x - x0)) * 3;
    const col = [r!, g!, bl!].map((val, j) => Math.min(255, (val * shade) * (1 - haze) + sky[j]! * haze));
    layer[k] = col[0]!; layer[k + 1] = col[1]!; layer[k + 2] = col[2]!;
    alpha[(y - y0) * bw + (c.x - x0)] = 255;
  }
}
// Softness like the painting, and a soft mask edge.
const soft = await sharp(layer, { raw: { width: bw, height: bh, channels: 3 } }).blur(Number(process.env.SOFT ?? 1.6)).raw().toBuffer();
const a = await sharp(alpha, { raw: { width: bw, height: bh, channels: 1 } }).blur(Number(process.env.EDGE ?? 1.2)).extractChannel(0).raw().toBuffer();
// Pixels the new flag does not cover but the old one did (thin slivers): fill with sky so no old colour is left.
const outBuf = Buffer.from(page);
const mask = Buffer.alloc(W * H);
for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
  const gx = x + x0, gy = y + y0, i = at(gx, gy), m = a[y * bw + x]! / 255;
  if (gx < poleX) continue;
  const old = isFlag(i) && m < 0.5;
  const w = old ? 1 : m;
  if (w <= 0) continue;
  const src = old ? sky : [soft[(y * bw + x) * 3]!, soft[(y * bw + x) * 3 + 1]!, soft[(y * bw + x) * 3 + 2]!];
  for (let k = 0; k < 3; k++) outBuf[i + k] = Math.round(page[i + k]! * (1 - w) + src[k]! * w);
  mask[gy * W + gx] = Math.round(w * 255);
}
let diff = 0;
for (let p = 0; p < W * H; p++) if (!mask[p]) for (let k = 0; k < 3; k++) if (outBuf[p * 3 + k] !== page[p * 3 + k]) diff++;
if (diff) throw new Error(`outside-mask pixels changed: ${diff}`);
await sharp(outBuf, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(`${out}.png`);
await sharp(mask, { raw: { width: W, height: H, channels: 1 } }).png().toFile(`${out}-mask.png`);
await sharp(outBuf, { raw: { width: W, height: H, channels: 3 } }).extract({ left: x0 - 150, top: y0 - 100, width: bw + 300, height: bh + 200 }).resize({ width: 900 }).png().toFile(`${out}-zoom.png`);
writeFileSync(`${out}.json`, JSON.stringify({ box: [x0, y0, x1, y1], sky, haze: +haze.toFixed(3), flagCols: [fx0, fx1], outsideMaskIdentical: true }, null, 1));
console.log(`haze ${haze.toFixed(2)}, flag x ${fx0}-${fx1}; ${out}.png`);
