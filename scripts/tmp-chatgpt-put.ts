// One-off: put a reviewed ChatGPT placement (tmp-chatgpt-place.ts: page-final.png + mask-final.png, made on the story
// ORIGINAL) into an order's CURRENT page. Inside this zone (its final mask, its story mask and its hair mask, minus every
// other instance's mask) the pixels come from page-final; everywhere else the current page stays byte-identical, so other
// zones' finished edits are kept. Writes a NEW page file and a new scene_renders + scene_results row (rule 5).
// Usage: tsx scripts/tmp-chatgpt-put.ts <kitPageDir>
import "dotenv/config";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { instances, sceneRenders, sceneResults, scenes, settingsVersions } from "../src/db/schema";
import { STORAGE_ROOT } from "../src/orders/service";

const kit = process.argv[2]!;
const info = JSON.parse(await readFile(join(kit, "info.json"), "utf8")) as { orderId: string; sceneId: string; instanceId: string; box: { left: number; top: number; width: number; height: number } };
const { orderId, sceneId, instanceId } = info;
const db = await getDb();
const [sv] = await db.select().from(settingsVersions).where(eq(settingsVersions.active, true)).limit(1);
const [scene] = await db.select().from(scenes).where(eq(scenes.id, sceneId));
const insts = await db.select().from(instances).where(eq(instances.sceneId, sceneId));
const hero = insts.find((i) => i.id === instanceId)!;
const [last] = await db.select().from(sceneResults).where(and(eq(sceneResults.orderId, orderId), eq(sceneResults.sceneId, sceneId))).orderBy(desc(sceneResults.id)).limit(1);
const raw = async (b: Buffer) => sharp(b).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const grey = async (p: string) => (await sharp(await readFile(p)).greyscale().raw().toBuffer({ resolveWithObject: true }));
const cur = await raw(await readFile(last?.path ?? scene!.originalPath));
const fin = await raw(await readFile(join(kit, "page-final.png")));
const org = await raw(await readFile(scene!.originalPath));
const { width: W, height: H } = cur.info;
if (fin.info.width !== W || fin.info.height !== H) throw new Error("page sizes differ");
const zone = new Uint8Array(W * H);
const addMask = async (p: string, v: number) => { const m = await grey(p); if (m.info.width !== W || m.info.height !== H) throw new Error(`mask size ${p}`); for (let i = 0; i < W * H; i++) if (m.data[i]! > 0) zone[i] = v; };
// the final mask is crop-sized (info.box); lift it onto the page
const finalMask = new Uint8Array(W * H);
{
  const m = await grey(join(kit, "mask-final.png")), b = info.box;
  if (m.info.width !== b.width || m.info.height !== b.height) throw new Error("final mask is not crop-sized");
  for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) if (m.data[y * b.width + x]! > 0) finalMask[(b.top + y) * W + b.left + x] = 1;
  // a kit finished with fill passes (tmp-fill.ts) carries the full-page union of every pass's mask
  if (existsSync(join(kit, "mask-final-page.png"))) { const pm = await grey(join(kit, "mask-final-page.png")); for (let i = 0; i < W * H; i++) if (pm.data[i]! >= 128) finalMask[i] = 1; }
  for (let i = 0; i < W * H; i++) if (finalMask[i]) zone[i] = 1;
}
await addMask(hero.maskPath, 1);
const hair = join(STORAGE_ROOT, "orders", orderId, "masks", `${instanceId}-hair.png`);
if (existsSync(hair)) await addMask(hair, 1);
for (const o of insts) if (o.id !== instanceId) await addMask(o.maskPath, 0);
// the reviewed final mask wins over other zones (it may clear an old curl drawn over another character)
for (let i = 0; i < W * H; i++) if (finalMask[i]) zone[i] = 1;
const ch = 3, out = Buffer.from(cur.data);
let changed = 0, outsideDiff = 0;
for (let i = 0; i < W * H; i++) {
  if (!zone[i]) continue;
  for (let c = 0; c < ch; c++) out[i * ch + c] = fin.data[i * ch + c]!;
  changed++;
}
for (let i = 0; i < W * H * ch; i++) if (!zone[(i / ch) | 0] && out[i] !== cur.data[i]) outsideDiff++;
if (outsideDiff) throw new Error("pixels outside the zone changed");
// page-final itself must equal the original outside its own mask (checked again here)
let finOutside = 0;
for (let i = 0; i < W * H; i++) if (!finalMask[i]) for (let c = 0; c < ch; c++) if (fin.data[i * ch + c] !== org.data[i * ch + c]) finOutside++;
if (finOutside) throw new Error("page-final differs from the original outside its mask");
const png = await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();

const prev = await db.select().from(sceneRenders).where(and(eq(sceneRenders.orderId, orderId), eq(sceneRenders.instanceId, instanceId))).orderBy(desc(sceneRenders.version)).limit(1);
const version = (prev[0]?.version ?? 0) + 1;
const dir = join(STORAGE_ROOT, "orders", orderId, "attempts", instanceId, `v${version}-chatgpt`);
await mkdir(dir, { recursive: true });
const outputPath = join(dir, "model.png"), compositePath = join(dir, "composite.png");
await sharp(await readFile(join(kit, "result.webp"))).png().toFile(outputPath);
await sharp(png).extract(info.box).png().toFile(compositePath);
await writeFile(join(dir, "mask.png"), await readFile(join(kit, "mask-final.png")));
const pagePath = join(STORAGE_ROOT, "orders", orderId, "scenes", `${sceneId}-chatgpt-v${version}.png`);
if (existsSync(pagePath)) throw new Error(`${pagePath} exists`);
await writeFile(pagePath, png);
const meta = await sharp(await readFile(join(kit, "result.webp"))).metadata();
const fills = existsSync(join(kit, "fills.json")) ? JSON.parse(await readFile(join(kit, "fills.json"), "utf8")) : null;
const now = new Date().toISOString();
await db.insert(sceneRenders).values({
  orderId, instanceId, version, candidate: 1, status: "ok", selected: true,
  qaScores: { outsideIdentical: true, manual: true }, qaReason: "ChatGPT result placed after operator review",
  outputSize: `${meta.width}x${meta.height}`, outputPath, compositePath, costUsd: 0, ms: 0,
  inputs: { source: "chatgpt-manual", kit, cropBox: info.box, prompt: join(kit, "prompt-detailed.txt"), mask: join(dir, "mask.png"), previousPage: last?.path ?? null, previousResultId: last?.id ?? null, fills },
  promptVersion: "manual", settingsVersion: sv?.id ?? 0, createdAt: now,
});
const flagged = (last?.flaggedInstances ?? []).filter((f) => f.instanceId !== instanceId);
await db.insert(sceneResults).values({ orderId, sceneId, status: flagged.length ? "flagged" : "done", path: pagePath, flaggedInstances: flagged, costUsd: 0, outsideUnionIdentical: last?.outsideUnionIdentical ?? true, createdAt: now });
console.log(JSON.stringify({ sceneId, version, changedPx: changed, status: flagged.length ? "flagged" : "done", stillFlagged: flagged.map((f) => f.instanceId), pagePath }));
process.exit(0);
