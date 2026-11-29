// Place a manually made result (e.g. from ChatGPT) for one zone into an order's CURRENT page, so the other zones'
// finished edits stay. Records it like any generation (rule 5) and writes a new scene result without that zone's flag.
// Usage: tsx scripts/tmp-place-manual.ts <orderId> <instanceId> <resultImage> [--allow-enlarge]
import "dotenv/config";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { instances, sceneRenders, sceneResults, scenes, settingsVersions } from "../src/db/schema";
import { STORAGE_ROOT } from "../src/orders/service";
import { composite } from "../src/pipeline/composite";
import { cropBinary, extractPng, readMaskBinary } from "../src/pipeline/maskops";
import { edgeSimilarity, outsideMaskDiff, seamDelta } from "../src/pipeline/qa";
import { loadSettings } from "../src/settings/load";

const [orderId, instanceId, resultPath] = process.argv.slice(2) as [string, string, string];
const allowEnlarge = process.argv.includes("--allow-enlarge");
const db = await getDb();
const settings = await loadSettings(db);
if (process.env.RAW) settings.masking = { ...settings.masking, skinToneMatch: false, sharpnessMatch: false, driftMatch: false };
const [sv] = await db.select().from(settingsVersions).where(eq(settingsVersions.active, true)).limit(1);
const [inst] = await db.select().from(instances).where(eq(instances.id, instanceId));
if (!inst) throw new Error("no instance");
const sceneId = inst.sceneId;
const [last] = await db.select().from(sceneResults).where(and(eq(sceneResults.orderId, orderId), eq(sceneResults.sceneId, sceneId))).orderBy(desc(sceneResults.id)).limit(1);
// A page Gemini never rendered: start from the original, box from the kit (tmp-chatgpt-kit-new.ts), and every other
// character zone of the page stays flagged until it is placed too.
const [scene] = await db.select().from(scenes).where(eq(scenes.id, sceneId));
const [r] = await db.select().from(sceneRenders).where(and(eq(sceneRenders.orderId, orderId), eq(sceneRenders.instanceId, instanceId))).orderBy(desc(sceneRenders.id)).limit(1);
const kitInfo = process.env.KIT ? JSON.parse(await readFile(join(process.env.KIT, "info.json"), "utf8")) as { box: Record<string, unknown> } : null;
if (!r && !kitInfo) throw new Error("zone never rendered: pass KIT=<kit dir>");
const inputs = (r?.inputs as Record<string, unknown> | undefined) ?? { kind: "character", standIn: false, longHair: true, view: inst.view, ageStage: inst.ageStage, cropBox: kitInfo!.box, prompt: "see kit prompt.txt" };
const box = (kitInfo?.box ?? inputs.cropBox) as { left: number; top: number; width: number; height: number };
const pagePath = last?.path ?? join(STORAGE_ROOT, "orders", orderId, "scenes", `${sceneId}.png`);
const pending = last ? (last.flaggedInstances ?? []) : (await db.select().from(instances).where(eq(instances.sceneId, sceneId))).filter((o) => o.kind !== "fixed_person").map((o) => ({ instanceId: o.id, reason: "not rendered yet (manual ChatGPT route)" }));
let page = await readFile(last?.path ?? scene!.originalPath);
// RESTORE: put the original art back inside this zone first, so an earlier attempt placed there (e.g. Gemini's best
// attempt) does not blend in at the feathered edge. Only pixels inside this zone's mask change.
if (process.env.RESTORE && last?.path) {
  const hp = join(STORAGE_ROOT, "orders", orderId, "masks", `${instanceId}-hair.png`);
  const z = await readMaskBinary(await readFile(process.env.MASK ?? (inputs.longHair && existsSync(hp) ? hp : inst.maskPath)), settings.masking.maskThreshold);
  const cur = await sharp(page).raw().toBuffer({ resolveWithObject: true });
  const org = await sharp(await readFile(scene!.originalPath)).raw().toBuffer();
  const ch = cur.info.channels;
  for (let i = 0; i < z.bin.length; i++) if (z.bin[i]) org.copy(cur.data, i * ch, i * ch, i * ch + ch);
  page = await sharp(cur.data, { raw: { width: cur.info.width, height: cur.info.height, channels: ch } }).png().toBuffer();
}
const hair = join(STORAGE_ROOT, "orders", orderId, "masks", `${instanceId}-hair.png`);
// MASK: a full-page mask prepared and reviewed beforehand (e.g. grown over the new hair by tmp-chatgpt-composite.ts)
const mask = process.env.MASK ? await readFile(process.env.MASK) : await fillHoles(await readFile(inputs.longHair && existsSync(hair) ? hair : inst.maskPath));
const res = await readFile(resultPath);
const meta = await sharp(res).metadata();
const enlargedBy = Math.max(box.width / meta.width!, box.height / meta.height!);
if (enlargedBy > 1 && !allowEnlarge) throw new Error(`result ${meta.width}x${meta.height} is smaller than the crop ${box.width}x${box.height} (rule 3); pass --allow-enlarge only with the owner's OK`);
const fitted = await sharp(res).removeAlpha().resize(box.width, box.height, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
const comp = await composite(page, fitted, mask, box as never, settings, { matchSkin: !inputs.standIn && !process.env.NOSKIN });
if (!comp.ok) throw new Error(comp.reason);
const outside = await outsideMaskDiff(page, comp.image, mask, settings.masking.maskThreshold);
if (!outside.identical) throw new Error("pixels outside the mask changed");
const m = await readMaskBinary(mask, settings.masking.maskThreshold);
const cm = cropBinary(m.bin, m.width, box as never);
const [o, c] = await Promise.all([extractPng(page, box as never), extractPng(comp.image, box as never)]);
const seam = await seamDelta(c, cm, box.width, box.height, settings.masking);
const edge = await edgeSimilarity(o, c, cm, box.width, box.height, settings.masking);

const prev = await db.select().from(sceneRenders).where(and(eq(sceneRenders.orderId, orderId), eq(sceneRenders.instanceId, instanceId))).orderBy(desc(sceneRenders.version)).limit(1);
const version = (prev[0]?.version ?? 0) + 1;
const dir = join(STORAGE_ROOT, "orders", orderId, "attempts", instanceId, `v${version}-manual`);
await mkdir(dir, { recursive: true });
const outputPath = join(dir, "model.png");
await sharp(res).png().toFile(outputPath);
const compositePath = join(dir, "composite.png");
await writeFile(compositePath, c);
// keep the page as it was before, then write the new page
const backup = last?.path ? join(STORAGE_ROOT, "orders", orderId, "scenes", "history", `${sceneId}-before-${instanceId}-v${version}.png`) : null;
await mkdir(join(STORAGE_ROOT, "orders", orderId, "scenes", "history"), { recursive: true });
if (last?.path && backup) await copyFile(last.path, backup);
await mkdir(join(STORAGE_ROOT, "orders", orderId, "scenes"), { recursive: true });
await writeFile(pagePath, comp.image);
const now = new Date().toISOString();
await db.insert(sceneRenders).values({
  orderId, instanceId, version, candidate: 1, status: "ok", selected: true,
  qaScores: { outsideIdentical: true, seamDelta: seam, edgeSsim: edge, manual: true },
  qaReason: "placed manually after operator review",
  outputSize: `${meta.width}x${meta.height}`, outputPath, compositePath, costUsd: 0, ms: 0,
  inputs: { ...inputs, source: "chatgpt-manual", resultPath, enlargedBy, previousPage: backup, mask: process.env.MASK ?? null, raw: !!process.env.RAW },
  promptVersion: "manual", settingsVersion: sv?.id ?? 0, createdAt: now,
});
const flagged = pending.filter((f) => f.instanceId !== instanceId);
await db.insert(sceneResults).values({ orderId, sceneId, status: flagged.length ? "flagged" : "done", path: pagePath, flaggedInstances: flagged, costUsd: 0, outsideUnionIdentical: last?.outsideUnionIdentical ?? true, createdAt: now });
await sharp(comp.image).resize({ width: 1600 }).png().toFile(join("out/order-test/ayah/chatgpt-placed", `${sceneId.split("-").pop()}-${instanceId}.png`));
console.log(JSON.stringify({ sceneId, instanceId, version, enlargedBy: +enlargedBy.toFixed(2), seam: +seam.toFixed(1), edgeSsim: +edge.toFixed(2), sceneStatus: flagged.length ? "flagged" : "done", stillFlagged: flagged.map((f) => f.instanceId) }));
process.exit(0);

async function fillHoles(png: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, outsideReach = new Uint8Array(W * H), stack: number[] = [];
  const push = (i: number) => { if (!outsideReach[i] && data[i]! < 128) { outsideReach[i] = 1; stack.push(i); } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (stack.length) { const i = stack.pop()!, x = i % W; if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (i >= W) push(i - W); if (i < W * (H - 1)) push(i + W); }
  // only small pinholes; a big enclosed area is deliberate (another zone inside this one)
  const seen = new Uint8Array(W * H);
  for (let s = 0; s < W * H; s++) {
    if (data[s]! >= 128 || outsideReach[s] || seen[s]) continue;
    const comp: number[] = [s]; seen[s] = 1;
    for (let k = 0; k < comp.length; k++) { const i = comp[k]!, x = i % W; for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < W * H && !seen[j] && data[j]! < 128 && !outsideReach[j]) { seen[j] = 1; comp.push(j); } }
    if (comp.length <= 2000) for (const i of comp) data[i] = 255;
  }
  return sharp(data, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
}
