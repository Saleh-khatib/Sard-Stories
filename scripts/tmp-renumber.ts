// Swap a shirt number on a page, Photoshop style (no model):
// 1. erase the old coloured number: mask of pixels in `box` whose colour is far from the cloth (red on white),
//    grown, filled from the surrounding cloth with a push-pull pyramid fill (keeps the large folds)
// 2. paint the new number with paintNumber (vector glyph, lit by the cloth's own light and folds)
// Writes page.png, erased.png, mask.png, report.json to outDir and checks only pixels inside the edit changed.
// Usage: tsx scripts/tmp-renumber.ts <spec.json>
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { paintNumber } from "./tmp-paint-number";

type Box = { left: number; top: number; width: number; height: number };
type Spec = {
  page: string; outDir: string; box: Box; inkThr?: number; grow?: number;
  paint: Parameters<typeof paintNumber>[1] | Parameters<typeof paintNumber>[1][];
};
const spec = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Spec;
mkdirSync(spec.outDir, { recursive: true });
const { data, info } = await sharp(spec.page).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, B = spec.box, bw = B.width, bh = B.height, n = bw * bh;
const one = (b: Buffer, w: number, h: number) => sharp(b, { raw: { width: w, height: h, channels: 1 } });
const band = await sharp(data, { raw: { width: W, height: H, channels: 3 } }).extract(B).raw().toBuffer();

// ink = saturated red: r well above g and b
const ink = Buffer.alloc(n);
const thr = spec.inkThr ?? 40;
const inkCols: number[][] = [];
for (let k = 0; k < n; k++) {
  const r = band[k * 3]!, g = band[k * 3 + 1]!, b = band[k * 3 + 2]!;
  if (r - Math.max(g, b) > thr) { ink[k] = 255; inkCols.push([r, g, b]); }
}
const hard = await one(ink, bw, bh).median(3).erode(spec.grow ?? 8) /* sharp 0.35: erode grows white */.extractChannel(0).raw().toBuffer();
const fillA = await one(hard, bw, bh).blur(2).extractChannel(0).raw().toBuffer();

// push-pull fill
const levels: { w: number; h: number; c: Float32Array[]; wt: Float32Array }[] = [];
{
  let w = bw, h = bh;
  let c = [0, 1, 2].map((ch) => { const a = new Float32Array(n); for (let k = 0; k < n; k++) a[k] = hard[k] ? 0 : band[k * 3 + ch]!; return a; });
  let wt = new Float32Array(n); for (let k = 0; k < n; k++) wt[k] = hard[k] ? 0 : 1;
  levels.push({ w, h, c, wt });
  while (w > 4 && h > 4) {
    const nw = Math.ceil(w / 2), nh = Math.ceil(h / 2);
    const nc = [0, 1, 2].map(() => new Float32Array(nw * nh)), nwt = new Float32Array(nw * nh);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = (y >> 1) * nw + (x >> 1), k = y * w + x; nwt[j]! += wt[k]!; for (let ch = 0; ch < 3; ch++) nc[ch]![j]! += c[ch]![k]!; }
    w = nw; h = nh; c = nc; wt = nwt; levels.push({ w, h, c, wt });
  }
  for (let li = levels.length - 2; li >= 0; li--) {
    const lv = levels[li]!, up = levels[li + 1]!;
    for (let y = 0; y < lv.h; y++) for (let x = 0; x < lv.w; x++) {
      const k = y * lv.w + x, j = Math.min(up.h - 1, y >> 1) * up.w + Math.min(up.w - 1, x >> 1);
      const a = Math.min(1, lv.wt[k]!), uw = up.wt[j]! || 1e-6;
      for (let ch = 0; ch < 3; ch++) { const own = lv.wt[k]! > 0 ? lv.c[ch]![k]! / lv.wt[k]! : 0; lv.c[ch]![k] = a * own + (1 - a) * (up.c[ch]![j]! / uw); }
      lv.wt[k] = 1;
    }
    for (let ch = 0; ch < 3; ch++) {
      const s = await one(Buffer.from(lv.c[ch]!.map((v) => Math.max(0, Math.min(255, v)))), lv.w, lv.h).blur(1.2).extractChannel(0).raw().toBuffer();
      for (let k = 0; k < lv.w * lv.h; k++) if (li > 0 || hard[k]) lv.c[ch]![k] = s[k]!;
    }
  }
}
const filled = levels[0]!.c;
const erasedPage = Buffer.from(data);
for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
  const k = y * bw + x, a = fillA[k]! / 255; if (a <= 0) continue;
  const i = ((B.top + y) * W + B.left + x) * 3;
  for (let ch = 0; ch < 3; ch++) erasedPage[i + ch] = Math.round(band[k * 3 + ch]! * (1 - a) + Math.max(0, Math.min(255, filled[ch]![k]!)) * a);
}

// colour of the old number (brightest third of the ink) unless given
inkCols.sort((a, b) => (b[0]! + b[1]! + b[2]!) - (a[0]! + a[1]! + a[2]!));
const topInk = inkCols.slice(0, Math.max(1, Math.floor(inkCols.length / 3)));
const inkColor = [0, 1, 2].map((c) => Math.round(topInk.reduce((s, v) => s + v[c]!, 0) / topInk.length)) as [number, number, number];
const paints = Array.isArray(spec.paint) ? spec.paint : [spec.paint];
const erasedPng = await sharp(erasedPage, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
const mask = Buffer.alloc(W * H);
for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) mask[(B.top + y) * W + B.left + x] = fillA[y * bw + x]!;
let cur = erasedPng;
for (const pt of paints) {
  pt.color ??= inkColor;
  const painted = await paintNumber(cur, pt);
  cur = painted.image;
  // edit mask = erase alpha ∪ glyph alphas; check nothing else changed
  const glyphA = await sharp(painted.alphaPng).extractChannel(0).raw().toBuffer();
  for (let p = 0; p < W * H; p++) mask[p] = Math.max(mask[p]!, glyphA[p]!);
}
const out = await sharp(cur).removeAlpha().raw().toBuffer();
let changed = 0, outside = 0;
for (let p = 0; p < W * H; p++) {
  const d = out[p * 3] !== data[p * 3] || out[p * 3 + 1] !== data[p * 3 + 1] || out[p * 3 + 2] !== data[p * 3 + 2];
  if (d) { changed++; if (!mask[p]) outside++; }
}
await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toFile(join(spec.outDir, "page.png"));
await sharp(erasedPng).extract(B).png().toFile(join(spec.outDir, "erased.png"));
await one(mask, W, H).png().toFile(join(spec.outDir, "mask.png"));
const report = { color: inkColor, changedPixels: changed, changedOutsideMask: outside, outsideIdentical: outside === 0, box: B };
writeFileSync(join(spec.outDir, "report.json"), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report));
