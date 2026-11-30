// One-off evaluation: paste an outside tool's result for one zone into the real page through our mask.
// The result is enlarged to the crop first, which production never does (rule 3); this is only to judge fit.
// Usage: tsx scripts/tmp-chatgpt-composite.ts <orderId> <instanceId> <resultImage> <outPrefix>
import "dotenv/config";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { instances, sceneRenders, sceneResults, scenes } from "../src/db/schema";
import { STORAGE_ROOT } from "../src/orders/service";
import { composite } from "../src/pipeline/composite";
import { cropBinary, extractPng, readMaskBinary } from "../src/pipeline/maskops";
import { edgeSimilarity, seamDelta } from "../src/pipeline/qa";
import { loadSettings } from "../src/settings/load";

const [orderId, instanceId, resultPath, outPrefix] = process.argv.slice(2) as [string, string, string, string];
const db = await getDb();
const settings = await loadSettings(db);
if (process.env.RAW) settings.masking = { ...settings.masking, skinToneMatch: false, sharpnessMatch: false, driftMatch: false };
const [r] = await db.select().from(sceneRenders).where(and(eq(sceneRenders.orderId, orderId), eq(sceneRenders.instanceId, instanceId))).orderBy(desc(sceneRenders.id)).limit(1);
const [inst] = await db.select().from(instances).where(eq(instances.id, instanceId));
const [scene] = await db.select().from(scenes).where(eq(scenes.id, inst!.sceneId));
// KIT=<kit dir>: a zone the pipeline never rendered (box from the kit, long-hair zone saved by the kit script)
const kitInfo = process.env.KIT ? JSON.parse(await readFile(join(process.env.KIT, "info.json"), "utf8")) as { box: Record<string, unknown> } : null;
const inputs = (r?.inputs as Record<string, unknown> | undefined) ?? { standIn: false, longHair: true, cropBox: kitInfo!.box };
const box = (kitInfo?.box ?? inputs.cropBox) as { left: number; top: number; width: number; height: number };
const [cur] = await db.select().from(sceneResults).where(and(eq(sceneResults.orderId, orderId), eq(sceneResults.sceneId, scene!.id))).orderBy(desc(sceneResults.id)).limit(1);
const page = await readFile(process.env.BASE === "current" && cur?.path ? cur.path : scene!.originalPath);
const hair = join(STORAGE_ROOT, "orders", orderId, "masks", `${instanceId}-hair.png`);
let mask: Buffer = await readFile(process.env.MASK ?? (inputs.longHair && existsSync(hair) ? hair : inst!.maskPath));
if (process.env.FILL_HOLES) mask = await fillHoles(mask);
// Fill black areas fully enclosed by white (pinholes that would let the original show through).
async function fillHoles(png: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, outside = new Uint8Array(W * H), stack: number[] = [];
  const push = (i: number) => { if (!outside[i] && data[i]! < 128) { outside[i] = 1; stack.push(i); } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (stack.length) { const i = stack.pop()!, x = i % W; if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (i >= W) push(i - W); if (i < W * (H - 1)) push(i + W); }
  let n = 0; for (let i = 0; i < W * H; i++) if (data[i]! < 128 && !outside[i]) { data[i] = 255; n++; }
  console.error(`filled ${n} hole pixels`);
  return sharp(data, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
}
const res = await readFile(resultPath);
const meta = await sharp(res).metadata();
const big = await sharp(res).removeAlpha().resize(box.width, box.height, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
if (process.env.TIGHT) { mask = await tightMask(mask, big, Number(process.env.TIGHT)); await writeFile(`${outPrefix}-final-mask.png`, mask); }
// Keep only the part of the zone the result really changed (plus a small margin), so a slightly different wall or sky
// redrawn by the outside tool never shows as a box the shape of the zone.
async function tightMask(png: Buffer, res: Buffer, thr: number): Promise<Buffer> {
  const { data: mk, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, bw = box.width, bh = box.height;
  const o = await sharp(page).extract(box as never).removeAlpha().raw().toBuffer();
  const n = await sharp(res).removeAlpha().raw().toBuffer();
  const ch = Buffer.alloc(bw * bh);
  for (let i = 0; i < bw * bh; i++) ch[i] = Math.max(Math.abs(o[i * 3]! - n[i * 3]!), Math.abs(o[i * 3 + 1]! - n[i * 3 + 1]!), Math.abs(o[i * 3 + 2]! - n[i * 3 + 2]!)) > thr ? 255 : 0;
  const margin = Number(process.env.TIGHT_MARGIN ?? 20);
  const near = await sharp(ch, { raw: { width: bw, height: bh, channels: 1 } }).median(5).dilate(margin).toColourspace("b-w").raw().toBuffer({ resolveWithObject: true });
  const c = near.info.channels;
  const head = await sharp(await readFile(inst!.maskPath)).greyscale().raw().toBuffer();
  let cut = 0;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const p = (box.top + y) * W + box.left + x;
    if (mk[p]! >= 128 && head[p]! < 128 && near.data[(y * bw + x) * c]! < 128) { mk[p] = 0; cut++; }
  }
  console.error(`tight: removed ${cut} unchanged px from the zone`);
  return sharp(mk, { raw: { width: W, height: info.height, channels: 1 } }).png().toBuffer();
}
if (process.env.GROW) { mask = await growMask(mask, big, Number(process.env.GROW)); await writeFile(`${outPrefix}-final-mask.png`, mask); }
// Grow the mask over pixels the result changed (e.g. long hair falling below the old mask), connected to the mask,
// never onto another character's zone on the same page.
async function growMask(png: Buffer, res: Buffer, thr: number): Promise<Buffer> {
  const { data: mk, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const o = await sharp(page).extract(box as never).removeAlpha().raw().toBuffer();
  const n = await sharp(res).removeAlpha().raw().toBuffer();
  const bw = box.width, bh = box.height, other = new Uint8Array(bw * bh);
  const others = await db.select().from(instances).where(eq(instances.sceneId, inst!.sceneId));
  for (const x of others) {
    if (x.id === instanceId) continue;
    const manual = join(STORAGE_ROOT, "orders", orderId, "masks", `${x.id}-manual.png`);
    const om = await sharp(await readFile(existsSync(manual) ? manual : x.maskPath)).greyscale().extract(box as never).dilate(25).raw().toBuffer();
    for (let i = 0; i < bw * bh; i++) if (om[i]! >= 128) other[i] = 1;
  }
  // Only grow around the head: within the base head zone's box, widened by GROW_PAD px, never below its bottom.
  const pad = Number(process.env.GROW_PAD ?? 1e9);
  const base = await sharp(await readFile(inst!.maskPath)).greyscale().extract(box as never).raw().toBuffer();
  let bx0 = bw, by0 = bh, bx1 = 0, by1 = 0;
  for (let i = 0; i < bw * bh; i++) if (base[i]! >= 128) { const x = i % bw, y = (i / bw) | 0; bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
  const inReach = (j: number) => { const x = j % bw, y = (j / bw) | 0; return x >= bx0 - pad && x <= bx1 + pad && y >= by0 - pad && y <= by1 + Number(process.env.GROW_BELOW ?? 0) && y <= Number(process.env.GROW_MAXY ?? 1e9); };
  const seen = new Uint8Array(bw * bh), st: number[] = [];
  const changed = (i: number) => Math.max(Math.abs(o[i * 3]! - n[i * 3]!), Math.abs(o[i * 3 + 1]! - n[i * 3 + 1]!), Math.abs(o[i * 3 + 2]! - n[i * 3 + 2]!)) > thr;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const i = y * bw + x; if (mk[(box.top + y) * W + box.left + x]! >= 128) { seen[i] = 1; st.push(i); } }
  let added = 0;
  while (st.length) {
    const i = st.pop()!, x = i % bw;
    for (const j of [x > 0 ? i - 1 : -1, x < bw - 1 ? i + 1 : -1, i - bw, i + bw]) {
      if (j < 0 || j >= bw * bh || seen[j] || other[j] || !changed(j) || !inReach(j)) continue;
      seen[j] = 1; st.push(j); added++;
    }
  }
  const grown = Buffer.alloc(bw * bh);
  for (let i = 0; i < bw * bh; i++) grown[i] = seen[i] ? 255 : 0;
  // close small gaps in the grown region, then put it back into the page mask
  const cl = await sharp(grown, { raw: { width: bw, height: bh, channels: 1 } }).dilate(6).erode(6).raw().toBuffer({ resolveWithObject: true });
  console.error(`closing output channels ${cl.info.channels}`);
  const closed = cl.info.channels === 1 ? cl.data : grown;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { const i = y * bw + x; if (closed[i]! >= 128 && !other[i]) mk[(box.top + y) * W + box.left + x] = 255; }
  console.error(`grew mask by ${added} px`);
  await sharp(grown, { raw: { width: bw, height: bh, channels: 1 } }).png().toFile(`${outPrefix}-grown-mask.png`);
  return sharp(mk, { raw: { width: W, height: info.height, channels: 1 } }).png().toBuffer();
}
const comp = await composite(page, big, mask, box as never, settings, { matchSkin: !inputs.standIn && !process.env.NOSKIN });
if (!comp.ok) throw new Error(comp.reason);
const m = await readMaskBinary(mask, settings.masking.maskThreshold);
const cm = cropBinary(m.bin, m.width, box as never);
const [o, c] = await Promise.all([extractPng(page, box as never), extractPng(comp.image, box as never)]);
const seam = await seamDelta(c, cm, box.width, box.height, settings.masking);
const ssim = await edgeSimilarity(o, c, cm, box.width, box.height, settings.masking);
console.log(JSON.stringify({ result: `${meta.width}x${meta.height}`, crop: `${box.width}x${box.height}`, enlargedBy: +(box.width / (meta.width ?? 1)).toFixed(2), seam: +seam.toFixed(1), seamMax: settings.qa.seamDeltaMax, edgeSsim: +ssim.toFixed(2), edgeSsimMin: settings.qa.edgeSsimMin }));
await sharp(c).resize({ height: 1600 }).png().toFile(`${outPrefix}-crop.png`);
await sharp(comp.image).resize({ width: 1600 }).png().toFile(`${outPrefix}-page.png`);
process.exit(0);
