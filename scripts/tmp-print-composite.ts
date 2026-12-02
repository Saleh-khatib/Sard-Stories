// Composite a ChatGPT "print on the shirt" result into an order page through a mask of only the pixels the print
// changed (inside the kit's red box), grown and feathered. Pixels where the mask is 0 are copied byte for byte.
// Usage: tsx scripts/tmp-print-composite.ts <kitDir> <resultPng> <outDir> [--page <pagePng>]
// Writes <outDir>/mask.png (page sized), crop.png, page.png and report.json.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

type Box = { left: number; top: number; width: number; height: number };
const [kitDir, resultPath, outDir] = process.argv.slice(2) as [string, string, string];
const pageArg = process.argv.indexOf("--page");
const info = JSON.parse(readFileSync(join(kitDir, "info.json"), "utf8")) as { scene: string; box: Box; editRect: Box; order: string };
const pagePath = pageArg > 0 ? process.argv[pageArg + 1]! : `storage/orders/${info.order}/scenes/${info.scene}.png`;
const thr = Number(process.env.THR ?? 28), grow = Number(process.env.GROW ?? 6), feather = Number(process.env.FEATHER ?? 3);
mkdirSync(outDir, { recursive: true });

const page = await sharp(pagePath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = page.info.width, H = page.info.height;
const { box, editRect } = info;
const rm = await sharp(resultPath).metadata();
if ((rm.width ?? 0) < box.width || (rm.height ?? 0) < box.height) throw new Error(`result ${rm.width}x${rm.height} is smaller than the crop ${box.width}x${box.height}: would need enlarging`);
const res = await sharp(resultPath).removeAlpha().resize(box.width, box.height, { kernel: "lanczos3" }).raw().toBuffer();
const orig = await sharp(page.data, { raw: { width: W, height: H, channels: 3 } }).extract(box).raw().toBuffer();

// where the print is: big colour change, inside the red box only
const n = box.width * box.height;
const diff = Buffer.alloc(n);
const rx0 = editRect.left - box.left, ry0 = editRect.top - box.top, rx1 = rx0 + editRect.width, ry1 = ry0 + editRect.height;
for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
  if (x < rx0 || x >= rx1 || y < ry0 || y >= ry1) continue;
  const k = y * box.width + x;
  if (process.env.MODE === "gold") {
    // the print colour: warm yellow (red and green high, blue low), which the blue/claret stripes never have
    const r = res[k * 3]!, gg = res[k * 3 + 1]!, b = res[k * 3 + 2]!;
    const yellow = Math.min(r, gg) - b - Math.max(0, r - gg - 70) * 2; // drops orange-red skin/claret
    diff[k] = Math.max(0, Math.min(255, yellow));
    continue;
  }
  let d = 0;
  for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(res[k * 3 + c]! - orig[k * 3 + c]!));
  diff[k] = d;
}
const sm = await sharp(diff, { raw: { width: box.width, height: box.height, channels: 1 } }).blur(1.5).extractChannel(0).raw().toBuffer();
const bin = Buffer.alloc(n);
for (let k = 0; k < n; k++) bin[k] = sm[k]! > thr ? 255 : 0;
// drop specks: keep components larger than 0.05% of the box
const minArea = Math.max(40, editRect.width * editRect.height * 0.0005), seen = new Uint8Array(n);
for (let s = 0; s < n; s++) {
  if (!bin[s] || seen[s]) continue;
  const comp = [s]; seen[s] = 1;
  for (let i = 0; i < comp.length; i++) { const p = comp[i]!, x = p % box.width; for (const q of [x > 0 ? p - 1 : -1, x < box.width - 1 ? p + 1 : -1, p - box.width, p + box.width]) if (q >= 0 && q < n && bin[q] && !seen[q]) { seen[q] = 1; comp.push(q); } }
  if (comp.length < minArea) for (const p of comp) bin[p] = 0;
}
if (process.env.MODE === "gold") {
  // only on the shirt: blue or claret cloth in the ORIGINAL crop, grown a little so the print edge fits
  const shirt = Buffer.alloc(n);
  for (let k = 0; k < n; k++) {
    const r = orig[k * 3]!, g = orig[k * 3 + 1]!, b = orig[k * 3 + 2]!;
    if ((b > r + 10 && b > g + 10) || (r > g + 30 && b > g - 5 && r - b < 90)) shirt[k] = 255;
  }
  const shirtG = await sharp(shirt, { raw: { width: box.width, height: box.height, channels: 1 } }).median(5).dilate(Math.round(box.width / 90)).extractChannel(0).raw().toBuffer();
  for (let k = 0; k < n; k++) if (!shirtG[k]) bin[k] = 0;
  // fill small holes inside the letters (shadowed gold), not big ones like the 9's loop
  const maxHole = editRect.width * editRect.height * 0.004, reach = new Uint8Array(n);
  const st: number[] = [];
  const push = (i: number) => { if (!reach[i] && !bin[i]) { reach[i] = 1; st.push(i); } };
  for (let x = 0; x < box.width; x++) { push(x); push((box.height - 1) * box.width + x); }
  for (let y = 0; y < box.height; y++) { push(y * box.width); push(y * box.width + box.width - 1); }
  // flood from the border marks the big outside; enclosed regions are holes
  while (st.length) { const p = st.pop()!, x = p % box.width; for (const q of [x > 0 ? p - 1 : -1, x < box.width - 1 ? p + 1 : -1, p - box.width, p + box.width]) if (q >= 0 && q < n) push(q); }
  const hs = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    if (bin[s] || reach[s] || hs[s]) continue;
    const comp = [s]; hs[s] = 1;
    for (let i = 0; i < comp.length; i++) { const p = comp[i]!, x = p % box.width; for (const q of [x > 0 ? p - 1 : -1, x < box.width - 1 ? p + 1 : -1, p - box.width, p + box.width]) if (q >= 0 && q < n && !bin[q] && !reach[q] && !hs[q]) { hs[q] = 1; comp.push(q); } }
    if (comp.length <= maxHole) for (const p of comp) bin[p] = 255;
  }
}
let m = await sharp(bin, { raw: { width: box.width, height: box.height, channels: 1 } }).dilate(grow).extractChannel(0).raw().toBuffer();
m = await sharp(m, { raw: { width: box.width, height: box.height, channels: 1 } }).blur(feather).extractChannel(0).raw().toBuffer();
// keep the feather inside the red box
for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) if (x < rx0 || x >= rx1 || y < ry0 || y >= ry1) m[y * box.width + x] = 0;

const out = Buffer.from(page.data);
const fullMask = Buffer.alloc(W * H);
let masked = 0;
for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
  const a = m[y * box.width + x]! / 255;
  if (a <= 0) continue;
  masked++;
  const px = box.left + x, py = box.top + y, i = (py * W + px) * 3, k = (y * box.width + x) * 3;
  fullMask[py * W + px] = m[y * box.width + x]!;
  for (let c = 0; c < 3; c++) out[i + c] = Math.round(page.data[i + c]! * (1 - a) + res[k + c]! * a);
}
let outsideChanged = 0;
for (let p = 0; p < W * H; p++) if (!fullMask[p] && (out[p * 3] !== page.data[p * 3] || out[p * 3 + 1] !== page.data[p * 3 + 1] || out[p * 3 + 2] !== page.data[p * 3 + 2])) outsideChanged++;
const pagePng = await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
writeFileSync(join(outDir, "page.png"), pagePng);
await sharp(fullMask, { raw: { width: W, height: H, channels: 1 } }).png().toFile(join(outDir, "mask.png"));
await sharp(pagePng).extract(box).png().toFile(join(outDir, "crop.png"));
const report = { pagePath, scene: info.scene, box, editRect, resultSize: `${rm.width}x${rm.height}`, downscale: +((rm.width ?? 0) / box.width).toFixed(2), maskedPixels: masked, outsideChanged, outsideIdentical: outsideChanged === 0, thr, grow, feather };
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report));
