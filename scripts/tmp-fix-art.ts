// One-off: correct details in a story's master art (wrong flags, a misspelt sign) with the image model.
// Crops a panel, sends it with reference images, and pastes the result back ONLY through feathered rectangles,
// so every pixel outside them stays byte-identical. Writes candidates for review; never touches the page itself.
// usage: tmp-fix-art.ts JOB.json   (see out/order-test/review/art-jobs/*.json)
import "dotenv/config";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
import { makeClient, generateImage, imagePart, type GeneratedImage } from "../src/pipeline/genai";

type Rect = [number, number, number, number]; // x0 y0 x1 y1 in page pixels
type Job = { page: string; outDir: string; crop: Rect; aspect: string; rects: Rect[]; feather: number; refs: { label: string; file: string }[]; prompt: string; model: string; size: "1K" | "2K" | "4K"; candidates: number };

const job = JSON.parse(await readFile(process.argv[2]!, "utf8")) as Job;
const settings = await loadSettings(await getDb());
const client = makeClient(settings);
await mkdir(job.outDir, { recursive: true });

const [cx0, cy0, cx1, cy1] = job.crop;
const cw = cx1 - cx0, ch = cy1 - cy0;
const page = sharp(job.page);
const meta = await page.metadata();
const crop = await sharp(job.page).removeAlpha().extract({ left: cx0, top: cy0, width: cw, height: ch }).png().toBuffer();
await writeFile(`${job.outDir}/crop.png`, crop);

// Mask in crop space: white inside the rectangles, feathered.
const rects = job.rects.map(([a, b, c, d]) => `<rect x="${a - cx0}" y="${b - cy0}" width="${c - a}" height="${d - b}" fill="white"/>`).join("");
const hard = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${ch}"><rect width="100%" height="100%" fill="black"/>${rects}</svg>`)).greyscale().extractChannel(0).png().toBuffer();
const mask = job.feather > 0 ? await sharp(hard).blur(job.feather).extractChannel(0).raw().toBuffer() : await sharp(hard).raw().toBuffer();
const hardRaw = await sharp(hard).raw().toBuffer();
await writeFile(`${job.outDir}/mask.png`, await sharp(mask, { raw: { width: cw, height: ch, channels: 1 } }).png().toBuffer());

const parts = [{ text: job.prompt }, imagePart(crop)];
for (const r of job.refs) parts.push({ text: `Reference: ${r.label}` }, imagePart(await sharp(r.file).flatten({ background: "#ffffff" }).png().toBuffer()));

const pageRaw = await sharp(job.page).removeAlpha().raw().toBuffer();
let total = 0;
for (let k = 1; k <= job.candidates; k++) {
  let g: GeneratedImage;
  try { g = await generateImage(client, settings, { model: job.model, parts, size: job.size, aspectRatio: job.aspect }); }
  catch (e) { console.log(`cand ${k} ERROR ${(e as Error).message.slice(0, 200)}`); continue; }
  total += g.costUsd;
  if (g.width < cw || g.height < ch) { console.log(`cand ${k} too small ${g.width}x${g.height} < ${cw}x${ch}, skipped (never enlarge)`); continue; }
  const model = await sharp(g.png).removeAlpha().resize(cw, ch, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
  await writeFile(`${job.outDir}/model-${k}.png`, await sharp(model, { raw: { width: cw, height: ch, channels: 3 } }).png().toBuffer());
  // Composite onto the full page through the feathered mask; everything outside the rectangles' feather stays identical.
  const out = Buffer.from(pageRaw);
  const W = meta.width!;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const m = mask[y * cw + x]!; if (!m) continue;
    const t = m / 255, pi = ((y + cy0) * W + (x + cx0)) * 3, ci = (y * cw + x) * 3;
    for (let c = 0; c < 3; c++) out[pi + c] = Math.round(pageRaw[pi + c]! * (1 - t) + model[ci + c]! * t);
  }
  // Proof: count changed pixels outside the dilated rectangles (must be 0).
  let outside = 0;
  for (let i = 0; i < W * meta.height!; i++) {
    const x = i % W, y = (i / W) | 0, inCrop = x >= cx0 && x < cx1 && y >= cy0 && y < cy1;
    if (inCrop && mask[(y - cy0) * cw + (x - cx0)]) continue;
    if (out[i * 3] !== pageRaw[i * 3] || out[i * 3 + 1] !== pageRaw[i * 3 + 1] || out[i * 3 + 2] !== pageRaw[i * 3 + 2]) outside++;
  }
  await writeFile(`${job.outDir}/page-${k}.png`, await sharp(out, { raw: { width: W, height: meta.height!, channels: 3 } }).png().toBuffer());
  const view = await sharp(out, { raw: { width: W, height: meta.height!, channels: 3 } }).extract({ left: cx0, top: cy0, width: cw, height: ch }).png().toBuffer();
  await writeFile(`${job.outDir}/view-${k}.png`, view);
  console.log(`cand ${k} ok ${g.width}x${g.height} $${g.costUsd.toFixed(3)} changedOutsideMask=${outside}`);
}
void hardRaw;
console.log(`total $${total.toFixed(3)}`);
process.exit(0);
