// One-off: a ChatGPT kit for a zone the pipeline has not rendered yet. Builds the long-hair zone and crop the way the
// order service and render step would, saves the hair mask with the order, and reuses the prompt of an already
// rendered zone with the same view and age (the prompt template only differs by those).
// Usage: tsx scripts/tmp-chatgpt-kit-new.ts <orderId> <instanceId> <outDir> <promptFile>
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { childProfiles, instances, scenes, type AgeStage } from "../src/db/schema";
import { STORAGE_ROOT } from "../src/orders/service";
import { cropInstance } from "../src/pipeline/crop";
import { growHairMask, isLongHair } from "../src/pipeline/hairmask";
import { cropBinary, extractPng, readMaskBinary } from "../src/pipeline/maskops";
import { outlineCrop } from "../src/pipeline/outline";
import { loadSettings } from "../src/settings/load";

const [orderId, instanceId, outDir, promptFile] = process.argv.slice(2) as [string, string, string, string];
const db = await getDb();
const settings = await loadSettings(db);
const [inst] = await db.select().from(instances).where(eq(instances.id, instanceId));
const [scene] = await db.select().from(scenes).where(eq(scenes.id, inst!.sceneId));
const page = await readFile(scene!.originalPath);
const others = (await db.select().from(instances).where(eq(instances.sceneId, inst!.sceneId))).filter((o) => o.id !== instanceId);
const profiles = await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId));
// The person painted into this zone (Mom, Dad...) by the zone's slot; the hero's profile otherwise.
const main = profiles.find((p) => p.slotKey === inst!.slotKey) ?? profiles[0];
let mask: Buffer = await readFile(inst!.maskPath);
const card = main!.featureCard as { hairStyle?: string };
if (!process.env.NOHAIR && isLongHair(card.hairStyle, settings.masking.longHairWords)) {
  const grown = await growHairMask(mask, await Promise.all(others.map((o) => readFile(o.maskPath))), settings.masking, page);
  if (grown) {
    mask = grown;
    await writeFile(join(STORAGE_ROOT, "orders", orderId, "masks", `${instanceId}-hair.png`), grown);
  }
}
const box = await cropInstance(page, mask, { paddingPct: settings.masking.cropPaddingPct, maskThreshold: settings.masking.maskThreshold });
const m = await readMaskBinary(mask, settings.masking.maskThreshold);
const crop = await extractPng(page, box);
await mkdir(outDir, { recursive: true });
const outlined = await outlineCrop(crop, cropBinary(m.bin, m.width, box), box.width, box.height);
const sheets = main!.sheets as Partial<Record<AgeStage, { path: string }>>;
const sheet = await readFile((sheets[inst!.ageStage as AgeStage] ?? sheets.child)!.path);
const fit = (b: Buffer) => sharp(b).resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true }).png().toBuffer();
await writeFile(join(outDir, "upload-1-original-crop.png"), await fit(crop));
await writeFile(join(outDir, "upload-2-outlined-crop.png"), await fit(outlined));
await writeFile(join(outDir, "upload-3-character-sheet.png"), await fit(sheet));
await writeFile(join(outDir, "prompt.txt"), await readFile(promptFile));
await writeFile(join(outDir, "info.json"), JSON.stringify({ box, page: scene!.id, view: inst!.view, hairMask: mask !== null }, null, 1));
console.log(`${scene!.id.split("-").pop()} ${instanceId} ${inst!.view} ${box.width}x${box.height}`);
process.exit(0);
