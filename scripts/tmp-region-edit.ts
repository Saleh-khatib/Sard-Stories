// One-off: edit one region of a story page (a misspelt shirt name, a kit, a person swapped for another).
// crop -> model (with optional reference images) -> scale DOWN to the crop (refused if it would need enlarging) ->
// mask = where the model really changed the picture (blurred colour difference, filled, feathered), optionally kept
// inside a LIMIT box -> composite. Pixels outside the mask stay byte-identical (checked). Writes candidates only:
// <out>/{crop,model,mask,composite}.png, page.png (full page), report.json. Installs nothing.
// usage: tmp-region-edit.ts SRC_PAGE OUT_DIR x,y,w,h PROMPT_FILE [--ref IMG]... [--limit x,y,w,h] [--thr 25] [--reuse]
import "dotenv/config";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { snapBox } from "../src/pipeline/crop";
import { generateImage, imagePart, makeClient } from "../src/pipeline/genai";
import { loadSettings } from "../src/settings/load";

const argv = process.argv.slice(2);
const [src, outDir, boxArg, promptFile] = argv as [string, string, string, string];
const refs: string[] = [];
let limit: number[] | null = null;
let thr = 25;
for (let i = 4; i < argv.length; i++) {
  if (argv[i] === "--ref") refs.push(argv[++i]!);
  else if (argv[i] === "--limit") limit = argv[++i]!.split(",").map(Number);
  else if (argv[i] === "--thr") thr = Number(argv[++i]);
}
const reuse = argv.includes("--reuse");
const prompt = (await readFile(promptFile, "utf8")).trim();
await mkdir(outDir, { recursive: true });

const s = await loadSettings();
const original = await sharp(src).png().toBuffer();
const { width: W = 0, height: H = 0 } = await sharp(original).metadata();
const [x, y, w, h] = boxArg.split(",").map(Number) as [number, number, number, number];
const c = snapBox({ left: x, top: y, width: Math.min(w, W - x), height: Math.min(h, H - y) }, W, H, 0);
const box = { left: c.left, top: c.top, width: c.width, height: c.height };
const crop = await sharp(original).extract(box).removeAlpha().png().toBuffer();
const big = Math.max(box.width, box.height);
const size = big > 2048 ? "4K" : big > 1024 ? "2K" : "1K";
const saved = `${outDir}/model.png`;
const parts = [imagePart(crop), ...(await Promise.all(refs.map(async (r) => imagePart(await sharp(r).removeAlpha().png().toBuffer())))), { text: prompt }];
const gen = reuse && existsSync(saved)
  ? { png: readFileSync(saved), ...(await sharp(saved).metadata().then((m) => ({ width: m.width!, height: m.height! }))), costUsd: 0, usage: null, ms: 0 }
  : await generateImage(makeClient(s), s, { model: s.models.sceneEdit, parts, size, aspectRatio: c.ratio });
if (gen.width < box.width || gen.height < box.height) throw new Error(`output ${gen.width}x${gen.height} is smaller than the crop ${box.width}x${box.height}: it would need enlarging`);
const bw = box.width, bh = box.height, n = bw * bh;
const fitted = await sharp(gen.png).resize(bw, bh, { fit: "fill", kernel: "lanczos3" }).removeAlpha().raw().toBuffer();
const orig = await sharp(crop).removeAlpha().raw().toBuffer();

// change mask: blurred colour difference -> threshold -> close (blur + threshold) -> fill holes -> limit -> feather
const blurA = await sharp(orig, { raw: { width: bw, height: bh, channels: 3 } }).blur(1.5).raw().toBuffer();
const blurB = await sharp(fitted, { raw: { width: bw, height: bh, channels: 3 } }).blur(1.5).raw().toBuffer();
const hard = Buffer.alloc(n);
for (let p = 0; p < n; p++) {
  const d = Math.max(Math.abs(blurA[p * 3]! - blurB[p * 3]!), Math.abs(blurA[p * 3 + 1]! - blurB[p * 3 + 1]!), Math.abs(blurA[p * 3 + 2]! - blurB[p * 3 + 2]!));
  hard[p] = d > thr ? 255 : 0;
}
const sigma = Math.max(4, big / 250);
const filled = await sharp(hard, { raw: { width: bw, height: bh, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer();
for (let p = 0; p < n; p++) filled[p] = filled[p]! > 90 ? 255 : 0;
const seen = new Uint8Array(n), stack: number[] = [];
for (let xx = 0; xx < bw; xx++) stack.push(xx, (bh - 1) * bw + xx);
for (let yy = 0; yy < bh; yy++) stack.push(yy * bw, yy * bw + bw - 1);
while (stack.length) {
  const p = stack.pop()!;
  if (seen[p] || filled[p]) continue;
  seen[p] = 1;
  const xx = p % bw;
  if (xx > 0) stack.push(p - 1);
  if (xx < bw - 1) stack.push(p + 1);
  if (p >= bw) stack.push(p - bw);
  if (p < n - bw) stack.push(p + bw);
}
for (let p = 0; p < n; p++) if (!seen[p]) filled[p] = 255;
if (limit) {
  const [lx, ly, lw, lh] = limit as [number, number, number, number];
  for (let p = 0; p < n; p++) {
    const px = box.left + (p % bw), py = box.top + Math.floor(p / bw);
    if (px < lx || px >= lx + lw || py < ly || py >= ly + lh) filled[p] = 0;
  }
}
const alpha = await sharp(filled, { raw: { width: bw, height: bh, channels: 1 } }).blur(2).extractChannel(0).raw().toBuffer();
const page = await sharp(original).removeAlpha().raw().toBuffer();
const comp = Buffer.from(orig);
const union = new Uint8Array(W * H);
for (let p = 0; p < n; p++) {
  const a = alpha[p]! / 255;
  if (a === 0) continue;
  for (let k = 0; k < 3; k++) comp[p * 3 + k] = Math.round(orig[p * 3 + k]! * (1 - a) + fitted[p * 3 + k]! * a);
  union[(box.top + Math.floor(p / bw)) * W + box.left + (p % bw)] = 1;
}
const out = Buffer.from(page);
for (let row = 0; row < bh; row++) comp.copy(out, ((box.top + row) * W + box.left) * 3, row * bw * 3, (row + 1) * bw * 3);
let diff = 0;
for (let p = 0; p < W * H; p++) if (!union[p]) for (let k = 0; k < 3; k++) if (page[p * 3 + k] !== out[p * 3 + k]) diff++;
if (diff) throw new Error(`pixels changed outside the mask: ${diff}`);

const raw3 = (b: Buffer) => sharp(b, { raw: { width: bw, height: bh, channels: 3 } }).png();
await writeFile(`${outDir}/crop.png`, crop);
await writeFile(saved, gen.png);
await sharp(alpha, { raw: { width: bw, height: bh, channels: 1 } }).png().toFile(`${outDir}/mask.png`);
await raw3(comp).toFile(`${outDir}/composite.png`);
await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(`${outDir}/page.png`);
const rep = { src, box, ratio: c.ratio, limit, thr, refs, model: s.models.sceneEdit, size, output: [gen.width, gen.height], maskPx: union.reduce((a, v) => a + v, 0), costUsd: gen.costUsd, usage: gen.usage, ms: gen.ms, prompt, settingsVersion: (s as { version?: number }).version ?? null };
await writeFile(`${outDir}/report.json`, JSON.stringify(rep, null, 2));
console.log(JSON.stringify({ outDir, box, output: rep.output, maskPx: rep.maskPx, costUsd: +gen.costUsd.toFixed(3) }));
process.exit(0);
