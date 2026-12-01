// One-off "content-aware fill" for leftover old hair on a plain, soft background (no model call).
// Each REGION rect (page px) is filled with background painted in from the pixels around it (push-pull pyramid fill),
// never from the protected side (PROTECT: x < rect.x0 for "left", e.g. the new head) or from the red scarf. The fill
// stops at the scarf's top edge in each column. The fill is composited through the pipeline's feathered mask and the
// pixels outside it are proven identical. Writes page-final.png, mask-final-page.png (full-page union with PREV_MASK)
// and review.png into <outDir>.
// Usage: REGIONS='[{"x0":..,"y0":..,"x1":..,"y1":..,"protect":"left"}]' [PREV_MASK=page-sized png] tsx scripts/tmp-fill.ts <basePage> <outDir>
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { composite } from "../src/pipeline/composite";
import { outsideMaskDiff } from "../src/pipeline/qa";
import { loadSettings } from "../src/settings/load";

type Rect = { x0: number; y0: number; x1: number; y1: number; protect?: "left" | "right" | "skin" | "sides"; noScarf?: boolean; bottom?: [number, number][] };
// a hand-traced lower edge (e.g. the scarf top), linear between points: the fill stops there and is never painted from below it
const bottomAt = (R: Rect, x: number) => {
  const b = R.bottom; if (!b?.length) return R.y1;
  if (x <= b[0]![0]) return Math.min(R.y1, b[0]![1]);
  for (let k = 1; k < b.length; k++) if (x <= b[k]![0]) { const [xa, ya] = b[k - 1]!, [xb, yb] = b[k]!; return Math.min(R.y1, Math.round(ya + ((yb - ya) * (x - xa)) / (xb - xa))); }
  return Math.min(R.y1, b.at(-1)![1]);
};
const [basePath, outDir] = process.argv.slice(2) as [string, string];
const regions = JSON.parse(process.env.REGIONS!) as Rect[];
const settings = await loadSettings(await getDb());
const base = await readFile(basePath);
const { data: px, info } = await sharp(base).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const PW = info.width, PH = info.height;
const scarf = (i: number) => { const r = px[i * 3]!, g = px[i * 3 + 1]!; return r > 100 && g < 0.35 * r; };
const fill = new Uint8Array(PW * PH), known = new Uint8Array(PW * PH);
const M = 40; // ring of background the fill is painted from
for (const R of regions) {
  for (let x = Math.max(0, R.x0); x <= Math.min(PW - 1, R.x1); x++) {
    // stop above the scarf: the first run of 6 scarf pixels going down
    let stop = bottomAt(R, x);
    if (!R.noScarf) for (let y = R.y0; y <= R.y1 - 6; y++) { let run = true; for (let k = 0; k < 6; k++) if (!scarf((y + k) * PW + x)) { run = false; break; } if (run) { stop = y - 3; break; } }
    for (let y = Math.max(0, R.y0); y <= Math.min(PH - 1, stop); y++) fill[y * PW + x] = 1;
  }
}
for (const R of regions) for (let y = Math.max(0, R.y0 - M); y <= Math.min(PH - 1, R.y1 + M); y++) for (let x = Math.max(0, R.x0 - M); x <= Math.min(PW - 1, R.x1 + M); x++) {
  const i = y * PW + x;
  if (fill[i] || scarf(i)) continue;
  if (R.protect === "left" && x < R.x0) continue;
  // "skin": the glow beside the new head may paint the fill, the head itself (skin, pinker than the orange glow) never
  if (R.protect === "skin" && x < R.x0 && (px[i * 3 + 2]! >= 0.5 * px[i * 3]! || px[i * 3 + 1]! >= 0.72 * px[i * 3]!)) continue;
  if (R.protect === "right" && x > R.x1) continue;
  if (R.protect === "sides" && (x < R.x0 || x > R.x1)) continue;
  if (y > bottomAt(R, x)) continue; // below the region is the scarf / body
  known[i] = 1;
}
// bounding box of the work
let bx0 = PW, by0 = PH, bx1 = 0, by1 = 0;
for (let i = 0; i < PW * PH; i++) if (fill[i] || known[i]) { const x = i % PW, y = (i / PW) | 0; bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
const box = { left: bx0, top: by0, width: bx1 - bx0 + 1, height: by1 - by0 + 1 };
const W = box.width, H = box.height;
// push-pull: weighted pyramid down (known pixels only), then fill unknowns from coarser levels on the way up
type Lv = { w: number; h: number; c: Float32Array; a: Float32Array };
const lv0: Lv = { w: W, h: H, c: new Float32Array(W * H * 3), a: new Float32Array(W * H) };
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (box.top + y) * PW + box.left + x, j = y * W + x; if (known[i]) { lv0.a[j] = 1; for (let c = 0; c < 3; c++) lv0.c[j * 3 + c] = px[i * 3 + c]!; } }
const levels: Lv[] = [lv0];
while (levels.at(-1)!.w > 2 || levels.at(-1)!.h > 2) {
  const p = levels.at(-1)!, w = Math.ceil(p.w / 2), h = Math.ceil(p.h / 2), n: Lv = { w, h, c: new Float32Array(w * h * 3), a: new Float32Array(w * h) };
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const s = y * p.w + x, d = (y >> 1) * w + (x >> 1), a = p.a[s]!; if (!a) continue; n.a[d]! += a; for (let c = 0; c < 3; c++) n.c[d * 3 + c]! += p.c[s * 3 + c]! * a; }
  for (let d = 0; d < w * h; d++) if (n.a[d]) { for (let c = 0; c < 3; c++) n.c[d * 3 + c]! /= n.a[d]!; n.a[d] = Math.min(1, n.a[d]!); }
  levels.push(n);
}
// the coarsest level: any empty cell takes the mean of the known ones (else it would stay black)
{
  const top = levels.at(-1)!; let n = 0; const mean = [0, 0, 0];
  for (let d = 0; d < top.w * top.h; d++) if (top.a[d]) { n++; for (let c = 0; c < 3; c++) mean[c]! += top.c[d * 3 + c]!; }
  for (let d = 0; d < top.w * top.h; d++) if (!top.a[d]) { for (let c = 0; c < 3; c++) top.c[d * 3 + c] = mean[c]! / Math.max(1, n); top.a[d] = 1; }
}
for (let k = levels.length - 2; k >= 0; k--) {
  const f = levels[k]!, g = levels[k + 1]!;
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
    const j = y * f.w + x, a = f.a[j]!;
    if (a >= 1) continue;
    // bilinear sample of the coarser level
    const gx = Math.min(g.w - 1, Math.max(0, (x - 0.5) / 2)), gy = Math.min(g.h - 1, Math.max(0, (y - 0.5) / 2));
    const x0 = Math.floor(gx), y0 = Math.floor(gy), x1 = Math.min(g.w - 1, x0 + 1), y1 = Math.min(g.h - 1, y0 + 1), fx = gx - x0, fy = gy - y0;
    for (let c = 0; c < 3; c++) {
      const v = (1 - fy) * ((1 - fx) * g.c[(y0 * g.w + x0) * 3 + c]! + fx * g.c[(y0 * g.w + x1) * 3 + c]!) + fy * ((1 - fx) * g.c[(y1 * g.w + x0) * 3 + c]! + fx * g.c[(y1 * g.w + x1) * 3 + c]!);
      f.c[j * 3 + c] = a * f.c[j * 3 + c]! + (1 - a) * v;
    }
    f.a[j] = 1;
  }
}
const out = Buffer.alloc(W * H * 3);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (box.top + y) * PW + box.left + x, j = y * W + x; for (let c = 0; c < 3; c++) out[j * 3 + c] = fill[i] ? Math.round(lv0.c[j * 3 + c]!) : px[i * 3 + c]!; }
const filled = await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
// mask: the fill area, grown 3 px so the feather starts on clean background
const mk = Buffer.alloc(PW * PH);
for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) if (fill[y * PW + x]) for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const xx = x + dx, yy = y + dy; if (xx >= box.left && yy >= box.top && xx < box.left + W && yy < box.top + H && (fill[yy * PW + xx] || known[yy * PW + xx])) mk[yy * PW + xx] = 255; }
const pageMask = await sharp(mk, { raw: { width: PW, height: PH, channels: 1 } }).png().toBuffer();
const comp = await composite(base, filled, pageMask, box as never, settings, { matchSkin: false });
if (!comp.ok) throw new Error(comp.reason);
const diff = await outsideMaskDiff(base, comp.image, pageMask, settings.masking.maskThreshold);
if (!diff.identical) throw new Error("pixels outside the fill changed");
await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, "page-final.png"), comp.image);
await writeFile(join(outDir, "fill-mask.png"), pageMask);
if (process.env.PREV_MASK) {
  const pm = await sharp(await readFile(process.env.PREV_MASK)).greyscale().raw().toBuffer();
  for (let i = 0; i < PW * PH; i++) if (pm[i]! >= 128) mk[i] = 255;
}
await writeFile(join(outDir, "mask-final-page.png"), await sharp(mk, { raw: { width: PW, height: PH, channels: 1 } }).png().toBuffer());
const parts = await Promise.all([base, comp.image].map((b) => sharp(b).extract(box).resize({ height: 700 }).png().toBuffer()));
const tw = (await sharp(parts[0]!).metadata()).width!;
await sharp({ create: { width: tw * 2 + 10, height: 700, channels: 3, background: "#111" } }).composite(parts.map((p, i) => ({ input: p, left: i * (tw + 10), top: 0 }))).png().toFile(join(outDir, "review.png"));
console.log(JSON.stringify({ box, fillPx: fill.reduce((a, v) => a + v, 0), outsideIdentical: diff.identical }));
process.exit(0);
