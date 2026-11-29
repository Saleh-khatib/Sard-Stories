// One-off: the exact inputs and prompt Gemini got for one zone, saved for a manual test in another tool.
// Usage: tsx scripts/tmp-chatgpt-kit.ts <orderId> <instanceId> <outDir> [slotKey of the person painted in]
import "dotenv/config";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { childProfiles, instances, sceneRenders, scenes, type AgeStage } from "../src/db/schema";
import { STORAGE_ROOT } from "../src/orders/service";
import { cropBinary, extractPng, readMaskBinary } from "../src/pipeline/maskops";
import { outlineCrop } from "../src/pipeline/outline";
import { loadSettings } from "../src/settings/load";

const [orderId, instanceId, outDir, slot] = process.argv.slice(2) as [string, string, string, string | undefined];
const db = await getDb();
const settings = await loadSettings(db);
const [r] = await db.select().from(sceneRenders).where(and(eq(sceneRenders.orderId, orderId), eq(sceneRenders.instanceId, instanceId), eq(sceneRenders.version, 1))).orderBy(desc(sceneRenders.id)).limit(1);
const [inst] = await db.select().from(instances).where(eq(instances.id, instanceId));
const [scene] = await db.select().from(scenes).where(eq(scenes.id, inst!.sceneId));
const inputs = r!.inputs as Record<string, unknown>;
const box = inputs.cropBox as never;
const page = await readFile(scene!.originalPath);
const hair = join(STORAGE_ROOT, "orders", orderId, "masks", `${instanceId}-hair.png`);
const mask = await readFile(inputs.longHair && existsSync(hair) ? hair : inst!.maskPath);
const m = await readMaskBinary(mask, settings.masking.maskThreshold);
const b = box as { width: number; height: number };
const crop = await extractPng(page, box);
await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, "1-original-crop.png"), crop);
await writeFile(join(outDir, "2-outlined-crop.png"), await outlineCrop(crop, cropBinary(m.bin, m.width, box), b.width, b.height));
const profiles = await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId));
const p = slot ? profiles.find((x) => x.slotKey === slot) : profiles[0];
const sheets = p!.sheets as Partial<Record<AgeStage, { path: string }>>;
await writeFile(join(outDir, "3-character-sheet.png"), await readFile((sheets[inputs.ageStage as AgeStage] ?? sheets.child)!.path));
await writeFile(join(outDir, "prompt.txt"), String(inputs.prompt));
await writeFile(join(outDir, "0-full-page.png"), page);
console.log(JSON.stringify({ box, page: scene!.id, prompt: inputs.prompt }, null, 1));
process.exit(0);
