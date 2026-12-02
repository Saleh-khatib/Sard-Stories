// Replace painted lines of text on a page, Photoshop style (no model):
// 1. text mask: pixels clearly brighter than the local sky (median background) inside the given band, grown to cover the glow
// 2. erase: fill the masked pixels from the surrounding sky with a push-pull pyramid fill, then put back sky grain
// 3. set the new text with fontkit in the given font, coloured and glowing like the original lettering
// Only pixels inside the final edit mask change; the script checks that.
// Usage: tsx scripts/tmp-retext.ts <spec.json>
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import * as fontkit from "fontkit";

type Spec = {
  page: string; outDir: string;
  band: { left: number; top: number; width: number; height: number }; // where the old lines are
  lines: { text: string; cx: number; baseline: number; capHeight: number; italic?: boolean }[];
  font: string; fontName?: string;
  color?: [number, number, number]; glow?: number; soft?: number; textThr?: number; grow?: number; grain?: number; bold?: number;
  erase?: { left: number; top: number; width: number; height: number }; // where to look for old text (default: the band)
};
const spec = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Spec;
mkdirSync(spec.outDir, { recursive: true });
const { data, info } = await sharp(spec.page).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
const B = spec.band, bw = B.width, bh = B.height, n = bw * bh;
const one = (buf: Buffer, w: number, h: number) => sharp(buf, { raw: { width: w, height: h, channels: 1 } });
const band = await sharp(data, { raw: { width: W, height: H, channels: 3 } }).extract(B).raw().toBuffer();

// 1. text mask
const L = Buffer.alloc(n);
for (let k = 0; k < n; k++) L[k] = Math.round(0.299 * band[k * 3]! + 0.587 * band[k * 3 + 1]! + 0.114 * band[k * 3 + 2]!);
const bg = await one(L, bw, bh).resize(Math.round(bw / 8), Math.round(bh / 8)).median(9).resize(bw, bh, { kernel: "cubic" }).blur(6).extractChannel(0).raw().toBuffer();
const tm = Buffer.alloc(n);
const thr = spec.textThr ?? 22;
const E = spec.erase ?? B;
for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
  const px = B.left + x, py = B.top + y, k = y * bw + x;
  if (px < E.left || px >= E.left + E.width || py < E.top || py >= E.top + E.height) continue;
  if (L[k]! - bg[k]! > thr) tm[k] = 255;
}
const hard = await one(tm, bw, bh).median(3).erode(spec.grow ?? 9) /* sharp 0.35: erode grows white */.extractChannel(0).raw().toBuffer();
// soft edge for the fill
const fillA = await one(hard, bw, bh).blur(3).extractChannel(0).raw().toBuffer();

// 2. push-pull fill of the hole (known = outside the grown mask)
async function pushPull(): Promise<Float32Array[]> {
  const levels: { w: number; h: number; c: Float32Array[]; wt: Float32Array }[] = [];
  let w = bw, h = bh;
  let c = [0, 1, 2].map((ch) => { const a = new Float32Array(n); for (let k = 0; k < n; k++) a[k] = band[k * 3 + ch]!; return a; });
  let wt = new Float32Array(n); for (let k = 0; k < n; k++) wt[k] = hard[k]! > 0 ? 0 : 1;
  for (let k = 0; k < n; k++) for (let ch = 0; ch < 3; ch++) c[ch]![k]! *= wt[k]!;
  levels.push({ w, h, c, wt });
  while (w > 4 && h > 4) {
    const nw = Math.ceil(w / 2), nh = Math.ceil(h / 2);
    const nc = [0, 1, 2].map(() => new Float32Array(nw * nh)), nwt = new Float32Array(nw * nh);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = (y >> 1) * nw + (x >> 1), k = y * w + x; nwt[j]! += wt[k]!; for (let ch = 0; ch < 3; ch++) nc[ch]![j]! += c[ch]![k]!; }
    w = nw; h = nh; c = nc; wt = nwt; levels.push({ w, h, c, wt });
  }
  // pull: fill each level from the coarser one where weight is low
  for (let li = levels.length - 2; li >= 0; li--) {
    const lv = levels[li]!, up = levels[li + 1]!;
    for (let y = 0; y < lv.h; y++) for (let x = 0; x < lv.w; x++) {
      const k = y * lv.w + x, j = Math.min(up.h - 1, y >> 1) * up.w + Math.min(up.w - 1, x >> 1);
      const a = Math.min(1, lv.wt[k]!), uw = up.wt[j]! || 1e-6;
      for (let ch = 0; ch < 3; ch++) {
        const own = lv.wt[k]! > 0 ? lv.c[ch]![k]! / lv.wt[k]! : 0, coarse = up.c[ch]![j]! / uw;
        lv.c[ch]![k] = a * own + (1 - a) * coarse;
      }
      lv.wt[k] = 1;
    }
    // smooth the filled level a little to hide block edges
    for (let ch = 0; ch < 3; ch++) {
      const s = await one(Buffer.from(lv.c[ch]!.map((v) => Math.max(0, Math.min(255, v)))), lv.w, lv.h).blur(Math.max(0.3, 1.2)).extractChannel(0).raw().toBuffer();
      const isHole = li === 0 ? hard : null;
      for (let k = 0; k < lv.w * lv.h; k++) if (!isHole || isHole[k]) lv.c[ch]![k] = s[k]!;
    }
  }
  return levels[0]!.c;
}
const filled = await pushPull();
// sky grain: high-frequency of the band above the text (shifted copy), scaled down
const hf = new Float32Array(n);
{
  const blurL = await one(L, bw, bh).blur(2).extractChannel(0).raw().toBuffer();
  const shift = Math.round(bh * 0.5);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const sy = (y + shift) % bh, k2 = sy * bw + x;
    hf[y * bw + x] = hard[k2] ? 0 : (L[k2]! - blurL[k2]!) * (spec.grain ?? 0.7);
  }
}
const erased = Buffer.from(band);
for (let k = 0; k < n; k++) {
  const a = fillA[k]! / 255; if (a <= 0) continue;
  for (let ch = 0; ch < 3; ch++) erased[k * 3 + ch] = Math.round(band[k * 3 + ch]! * (1 - a) + Math.max(0, Math.min(255, filled[ch]![k]! + hf[k]!)) * a);
}

// colour of the old lettering: bright core of the text mask
let col = spec.color;
if (!col) {
  const vals: number[][] = [];
  for (let k = 0; k < n; k++) if (tm[k] && L[k]! - bg[k]! > thr * 2.5) vals.push([band[k * 3]!, band[k * 3 + 1]!, band[k * 3 + 2]!]);
  vals.sort((a, b) => (b[0]! + b[1]! + b[2]!) - (a[0]! + a[1]! + a[2]!));
  const top = vals.slice(0, Math.max(1, Math.floor(vals.length * 0.3)));
  col = [0, 1, 2].map((c) => Math.round(top.reduce((s, v) => s + v[c]!, 0) / top.length)) as [number, number, number];
}

// 3. new text
let font = fontkit.openSync(spec.font) as unknown as fontkit.Font & { fonts?: fontkit.Font[]; getFont?: (n: string) => fontkit.Font };
if (font.fonts) font = (spec.fontName ? font.getFont!(spec.fontName) : font.fonts[0]!) as typeof font;
let paths = "";
for (const ln of spec.lines) {
  const run = font.layout(ln.text);
  let x = 0, d = "";
  for (const [i, g] of run.glyphs.entries()) { d += g.path.translate(x, 0).toSVG(); x += run.positions[i]!.xAdvance; }
  const s = ln.capHeight / font.capHeight;
  const tx = ln.cx - B.left - (x * s) / 2, ty = ln.baseline - B.top;
  paths += `<path d="${d}" transform="translate(${tx} ${ty}) scale(${s} ${-s})${ln.italic ? " skewX(12)" : ""}" fill="#fff"${spec.bold ? ` stroke="#fff" stroke-width="${spec.bold / s}" stroke-linejoin="round"` : ""}/>`;
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${bw}" height="${bh}">${paths}</svg>`;
let ta = await sharp(Buffer.from(svg)).ensureAlpha().extractChannel(3).raw().toBuffer();
if (spec.soft) ta = await one(ta, bw, bh).blur(spec.soft).extractChannel(0).raw().toBuffer();
const glowA = await one(ta, bw, bh).blur(Math.max(2, spec.lines[0]!.capHeight * 0.12)).extractChannel(0).raw().toBuffer();
const result = Buffer.from(erased);
const glow = spec.glow ?? 0.35;
for (let k = 0; k < n; k++) {
  const g = (glowA[k]! / 255) * glow, a = ta[k]! / 255;
  for (let ch = 0; ch < 3; ch++) {
    let v = erased[k * 3 + ch]!;
    v = v + (col[ch]! - v) * g; // soft glow, like the original lettering
    v = v * (1 - a) + col[ch]! * a;
    result[k * 3 + ch] = Math.round(v);
  }
}

// write back, check only the band changed and only where edited
const out = Buffer.from(data);
let changed = 0;
for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
  const k = y * bw + x, i = ((B.top + y) * W + B.left + x) * 3;
  for (let ch = 0; ch < 3; ch++) { if (out[i + ch] !== result[k * 3 + ch]) changed++; out[i + ch] = result[k * 3 + ch]!; }
}
let outsideBand = 0;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  if (x >= B.left && x < B.left + bw && y >= B.top && y < B.top + bh) continue;
  const i = (y * W + x) * 3; if (out[i] !== data[i] || out[i + 1] !== data[i + 1] || out[i + 2] !== data[i + 2]) outsideBand++;
}
await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toFile(join(spec.outDir, "page.png"));
await sharp(erased, { raw: { width: bw, height: bh, channels: 3 } }).png().toFile(join(spec.outDir, "erased-band.png"));
await sharp(result, { raw: { width: bw, height: bh, channels: 3 } }).png().toFile(join(spec.outDir, "result-band.png"));
await one(hard, bw, bh).png().toFile(join(spec.outDir, "text-mask.png"));
const report = { color: col, changedValues: changed, outsideBandChanged: outsideBand, outsideIdentical: outsideBand === 0, band: B };
writeFileSync(join(spec.outDir, "report.json"), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report));
