// One-off evaluation: a whole page from an outside tool, pasted into the real page through every zone mask of the
// order (enlarged to page size first, which production never does: rule 3). Reports seam and structure per zone.
// Usage: tsx scripts/tmp-chatgpt-page.ts <orderId> <sceneId> <resultImage> <outPrefix>
import "dotenv/config";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { instances, scenes } from "../src/db/schema";
import { STORAGE_ROOT } from "../src/orders/service";
import { composite } from "../src/pipeline/composite";
import { cropInstance } from "../src/pipeline/crop";
import { cropBinary, extractPng, readMaskBinary } from "../src/pipeline/maskops";
import { edgeSimilarity, outsideMaskDiff, seamDelta } from "../src/pipeline/qa";
import { loadSettings } from "../src/settings/load";

const [orderId, sceneId, resultPath, outPrefix] = process.argv.slice(2) as [string, string, string, string];
const zones = (process.env.ZONES ?? "").split(",").filter(Boolean);
const db = await getDb();
const settings = await loadSettings(db);
const [scene] = await db.select().from(scenes).where(eq(scenes.id, sceneId));
const page = await readFile(scene!.originalPath);
const { width: W = 0, height: H = 0 } = await sharp(page).metadata();
const res = await readFile(resultPath);
const meta = await sharp(res).metadata();
const big = await sharp(res).removeAlpha().resize(W, H, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
const rows = (await db.select().from(instances).where(eq(instances.sceneId, sceneId))).filter((r) => zones.includes(r.id));
let running = page;
const report: Record<string, unknown>[] = [];
for (const r of rows) {
  const hair = join(STORAGE_ROOT, "orders", orderId, "masks", `${r.id}-hair.png`);
  const mask = await readFile(existsSync(hair) ? hair : r.maskPath);
  const box = await cropInstance(page, mask, { paddingPct: settings.masking.cropPaddingPct, maskThreshold: settings.masking.maskThreshold });
  const out = await extractPng(big, box);
  const comp = await composite(running, out, mask, box, settings, { matchSkin: false });
  if (!comp.ok) { report.push({ zone: r.id, error: comp.reason }); continue; }
  const m = await readMaskBinary(mask, settings.masking.maskThreshold);
  const cm = cropBinary(m.bin, m.width, box);
  const [o, c] = await Promise.all([extractPng(page, box), extractPng(comp.image, box)]);
  report.push({ zone: r.id, slot: r.slotKey, seam: +(await seamDelta(c, cm, box.width, box.height, settings.masking)).toFixed(1), edgeSsim: +(await edgeSimilarity(o, c, cm, box.width, box.height, settings.masking)).toFixed(2), outsideIdentical: (await outsideMaskDiff(running, comp.image, mask, settings.masking.maskThreshold)).identical });
  running = Buffer.from(comp.image);
}
console.log(JSON.stringify({ result: `${meta.width}x${meta.height}`, page: `${W}x${H}`, enlargedBy: +(W / (meta.width ?? 1)).toFixed(2), zones: report }, null, 1));
await sharp(running).resize({ width: 1600 }).png().toFile(`${outPrefix}-page.png`);
process.exit(0);
