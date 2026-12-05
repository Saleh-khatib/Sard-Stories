// One-off: repaint the "Al Nassr Dream" story pages (Al Nassr / Inter Miami kits, signs, players), region by region.
// Same method as tmp-barca-art.ts: crop -> model (+ reference images) -> scale down to the crop (never up) -> mask =
// where the model really changed the picture (blurred colour difference, filled, feathered) -> composite. Pixels
// outside the union of the masks stay byte-identical (checked). Regions and prompts: out/nassr/regions.json
// ({prompts: {key: text}, pages: {"13": [{box, prompt, refs?, thr?}]}}). Writes candidates to out/nassr/art/; installs nothing.
// usage: tmp-nassr-art.ts PAGE [REDO_REGIONS e.g. 0,2]  (other regions reuse their saved model.png when there is one)
import "dotenv/config";
import { execSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import sharp from "sharp";
import { snapBox } from "../src/pipeline/crop";
import { generateImage, imagePart, makeClient } from "../src/pipeline/genai";
import { loadSettings } from "../src/settings/load";

const STORY = "al-nassr-dream-1d4bd5";
const q = (sql: string) => execSync(`sqlite3 storage/app.sqlite "${sql}"`).toString().trim();
type R = { box: [number, number, number, number]; prompt: string; refs?: string[]; thr?: number };
const cfg = JSON.parse(readFileSync("out/nassr/regions.json", "utf8")) as { prompts: Record<string, string>; pages: Record<string, R[]> };
const PROMPTS = cfg.prompts;
const PAGES = cfg.pages;

const page = Number(process.argv[2]);
const redo = new Set((process.argv[3] ?? "").split(",").filter(Boolean).map(Number));
const regions = PAGES[String(page)];
if (!regions) throw new Error(`no regions for page ${page}`);
const src = q(`select image_path from story_pages where story_id='${STORY}' and number=${page}`);
const outDir = `out/nassr/art/p${page}`;
await mkdir(outDir, { recursive: true });

const s = await loadSettings();
const client = makeClient(s);
const model = s.models.sceneEdit;
const original = await sharp(src).png().toBuffer();
const { width: W = 0, height: H = 0 } = await sharp(original).metadata();
const running = await sharp(original).removeAlpha().raw().toBuffer();
const union = Buffer.alloc(W * H);
const report: unknown[] = [];

for (const [i, r] of regions.entries()) {
  const [x, y, w, h] = r.box;
  const c = snapBox({ left: x, top: y, width: Math.min(w, W - x), height: Math.min(h, H - y) }, W, H, 0);
  const box = { left: c.left, top: c.top, width: c.width, height: c.height };
  const crop = await sharp(running, { raw: { width: W, height: H, channels: 3 } }).extract(box).png().toBuffer();
  const big = Math.max(box.width, box.height);
  const size = big > 2048 ? "4K" : big > 1024 ? "2K" : "1K";
  const saved = `${outDir}/r${i}/model.png`;
  const gen = !redo.has(i) && existsSync(saved)
    ? { png: readFileSync(saved), ...(await sharp(saved).metadata().then((m) => ({ width: m.width!, height: m.height! }))), costUsd: 0, usage: null, ms: 0 }
    : await generateImage(client, s, { model, parts: [imagePart(crop), ...(await Promise.all((r.refs ?? []).map(async (f) => imagePart(await sharp(f).removeAlpha().png().toBuffer())))), { text: PROMPTS[r.prompt] ?? r.prompt }], size, aspectRatio: c.ratio });
  if (gen.width < box.width || gen.height < box.height) throw new Error(`region ${i}: output ${gen.width}x${gen.height} smaller than crop ${box.width}x${box.height}`);
  const fitted = await sharp(gen.png).resize(box.width, box.height, { fit: "fill", kernel: "lanczos3" }).removeAlpha().raw().toBuffer();
  const orig = await sharp(crop).removeAlpha().raw().toBuffer();

  // Change mask: blurred colour difference -> threshold -> fill (blur + threshold) -> feather.
  const n = box.width * box.height;
  const blurA = await sharp(orig, { raw: { width: box.width, height: box.height, channels: 3 } }).blur(1.5).raw().toBuffer();
  const blurB = await sharp(fitted, { raw: { width: box.width, height: box.height, channels: 3 } }).blur(1.5).raw().toBuffer();
  const hard = Buffer.alloc(n);
  for (let p = 0; p < n; p++) {
    const d = Math.max(Math.abs(blurA[p * 3]! - blurB[p * 3]!), Math.abs(blurA[p * 3 + 1]! - blurB[p * 3 + 1]!), Math.abs(blurA[p * 3 + 2]! - blurB[p * 3 + 2]!));
    hard[p] = d > (r.thr ?? 25) ? 255 : 0;
  }
  const sigma = Math.max(4, big / 250);
  const filled = await sharp(hard, { raw: { width: box.width, height: box.height, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer();
  for (let p = 0; p < n; p++) filled[p] = filled[p]! > 90 ? 255 : 0;
  // Fill holes: anything unchanged that the border cannot reach (a patch inside a repainted shirt) is repainted too.
  const seen = new Uint8Array(n), stack: number[] = [];
  const bw = box.width, bh = box.height;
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
  const alpha = await sharp(filled, { raw: { width: box.width, height: box.height, channels: 1 } }).blur(2).extractChannel(0).raw().toBuffer();

  const comp = Buffer.from(orig);
  for (let p = 0; p < n; p++) {
    const a = alpha[p]! / 255;
    if (a === 0) continue;
    for (let k = 0; k < 3; k++) comp[p * 3 + k] = Math.round(orig[p * 3 + k]! * (1 - a) + fitted[p * 3 + k]! * a);
    union[(box.top + Math.floor(p / box.width)) * W + box.left + (p % box.width)] = 255;
  }
  for (let row = 0; row < box.height; row++) comp.copy(running, ((box.top + row) * W + box.left) * 3, row * box.width * 3, (row + 1) * box.width * 3);

  const d = `${outDir}/r${i}`;
  await mkdir(d, { recursive: true });
  const raw3 = (b: Buffer) => sharp(b, { raw: { width: box.width, height: box.height, channels: 3 } }).png();
  await writeFile(`${d}/crop.png`, crop);
  await writeFile(`${d}/model.png`, gen.png);
  await sharp(alpha, { raw: { width: box.width, height: box.height, channels: 1 } }).png().toFile(`${d}/mask.png`);
  await raw3(comp).toFile(`${d}/composite.png`);
  const rep = { page, region: i, box, ratio: c.ratio, model, size, output: [gen.width, gen.height], costUsd: gen.costUsd, usage: gen.usage, ms: gen.ms, prompt: PROMPTS[r.prompt] ?? r.prompt, refs: r.refs ?? [], settingsVersion: (s as { version?: number }).version ?? null };
  await writeFile(`${d}/report.json`, JSON.stringify(rep, null, 2));
  report.push(rep);
  console.log(`p${page} r${i}: ${box.width}x${box.height} ${c.ratio} ${size} -> ${gen.width}x${gen.height} $${gen.costUsd.toFixed(3)} ${(gen.ms / 1000).toFixed(0)}s`);
}

// Outside every mask the page must be byte-identical to the original.
const o = await sharp(original).removeAlpha().raw().toBuffer();
let diff = 0;
for (let p = 0; p < W * H; p++) if (!union[p]) for (let k = 0; k < 3; k++) if (o[p * 3 + k] !== running[p * 3 + k]) diff++;
if (diff) throw new Error(`pixels changed outside the masks: ${diff}`);
await sharp(running, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(`${outDir}/page.png`);
await writeFile(`${outDir}/report.json`, JSON.stringify(report, null, 2));
console.log(`p${page}: outside-mask identical; ${outDir}/page.png`);
process.exit(0);
