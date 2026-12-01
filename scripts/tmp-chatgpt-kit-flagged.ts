// One-off: a ChatGPT kit for every flagged zone of an order's current pages, built from the zone's latest render
// (its exact prompt and crop box), so tmp-chatgpt-composite.ts can paste ChatGPT's result back through the same mask.
// Per page: 1-original-crop.png, 2-outlined-crop.png, 3-character-sheet.png (images 1-3 of the prompt), mask.png
// (white = the area to change, same size as the crop) and prompt.txt.
// Usage: tsx scripts/tmp-chatgpt-kit-flagged.ts <orderId> <outDir> (keep it under storage/orders/<orderId>/: kits hold a child's likeness)
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { childProfiles, instances, orderScenes, sceneRenders, sceneResults, scenes, type AgeStage } from "../src/db/schema";
import { cropBinary, extractPng, readMaskBinary } from "../src/pipeline/maskops";
import { outlineCrop } from "../src/pipeline/outline";
import { loadSettings } from "../src/settings/load";

const [orderId, outDir] = process.argv.slice(2) as [string, string];
const db = await getDb();
const settings = await loadSettings(db);
const links = await db.select().from(orderScenes).where(eq(orderScenes.orderId, orderId));
const profiles = await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId));
const fit = (b: Buffer) => sharp(b).resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true }).png().toBuffer();
const index: string[] = [];
for (const { sceneId } of links) {
  const [res] = await db.select().from(sceneResults).where(and(eq(sceneResults.orderId, orderId), eq(sceneResults.sceneId, sceneId))).orderBy(desc(sceneResults.id)).limit(1);
  if (!res || res.status === "done") continue;
  const [scene] = await db.select().from(scenes).where(eq(scenes.id, sceneId));
  const page = await readFile(scene!.originalPath);
  const num = sceneId.split("-p").at(-1)!;
  const flagged = res.flaggedInstances as { instanceId: string; reason: string }[];
  for (const [k, f] of flagged.entries()) {
    const [inst] = await db.select().from(instances).where(eq(instances.id, f.instanceId));
    const [r] = await db.select().from(sceneRenders).where(and(eq(sceneRenders.orderId, orderId), eq(sceneRenders.instanceId, f.instanceId))).orderBy(desc(sceneRenders.id)).limit(1);
    if (!inst || !r) continue;
    const inputs = r.inputs as { cropBox: { left: number; top: number; width: number; height: number }; prompt: string };
    // The first try's prompt, without the retry hint a later try adds.
    const [first] = await db.select().from(sceneRenders).where(and(eq(sceneRenders.orderId, orderId), eq(sceneRenders.instanceId, f.instanceId), eq(sceneRenders.version, r.version), eq(sceneRenders.candidate, 1))).limit(1);
    const prompt = ((first?.inputs as { prompt?: string } | undefined)?.prompt ?? inputs.prompt).trim();
    const box = inputs.cropBox;
    const m = await readMaskBinary(await readFile(inst.maskPath), settings.masking.maskThreshold);
    const crop = await extractPng(page, box);
    const bin = cropBinary(m.bin, m.width, box);
    const outlined = await outlineCrop(crop, bin, box.width, box.height);
    const maskPng = await sharp(Buffer.from(bin.map((v) => (v ? 255 : 0))), { raw: { width: box.width, height: box.height, channels: 1 } }).png().toBuffer();
    const profile = profiles.find((p) => p.slotKey === inst.slotKey) ?? profiles[0]!;
    const sheets = profile.sheets as Partial<Record<AgeStage, { path: string }>>;
    const sheet = await readFile((sheets[inst.ageStage as AgeStage] ?? sheets.child)!.path);
    const dir = join(outDir, `page-${num.padStart(2, "0")}${flagged.length > 1 ? `-${k + 1}` : ""}`);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "1-original-crop.png"), await fit(crop));
    await writeFile(join(dir, "2-outlined-crop.png"), await fit(outlined));
    await writeFile(join(dir, "3-character-sheet.png"), await fit(sheet));
    await writeFile(join(dir, "mask.png"), await fit(maskPng));
    await writeFile(join(dir, "prompt.txt"), `${prompt}\n`);
    await writeFile(join(dir, "info.json"), JSON.stringify({ orderId, sceneId, instanceId: f.instanceId, box, reason: f.reason }, null, 1));
    index.push(`page ${num}: ${f.instanceId} (${box.width}x${box.height}) - ${f.reason}`);
  }
}
await writeFile(join(outDir, "README.txt"), [
  "One folder per flagged page. In ChatGPT, upload 1-original-crop.png, 2-outlined-crop.png and 3-character-sheet.png in that order,",
  "then paste prompt.txt. mask.png shows the area that may change (white); the result is pasted back through this mask, so",
  "anything ChatGPT changes outside it is ignored. Save ChatGPT's image as result.png in the same folder.",
  "",
  ...index,
].join("\n"));
console.log(index.join("\n"));
process.exit(0);
