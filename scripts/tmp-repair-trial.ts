// Trial of repair-before-retry on real failed attempts of an order: re-composite the kept model output with the
// repair corrections, re-run the seam check and the vision judge, and save before/after crops for review.
// Usage: tsx scripts/tmp-repair-trial.ts <orderId> [limit]
import "dotenv/config";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { childProfiles, instances, sceneRenders, scenes, type AgeStage } from "../src/db/schema";
import { STORAGE_ROOT } from "../src/orders/service";
import { composite } from "../src/pipeline/composite";
import { makeClient } from "../src/pipeline/genai";
import { visionJudge } from "../src/pipeline/judge";
import { cropBinary, extractPng, readMaskBinary } from "../src/pipeline/maskops";
import { seamDelta } from "../src/pipeline/qa";
import { isRepairable, repairOpts } from "../src/pipeline/repair";
import type { FeatureCard } from "../src/pipeline/sheet";
import type { QaScores } from "../src/pipeline/verdict";
import { loadSettings } from "../src/settings/load";

const [orderId, limitArg] = process.argv.slice(2);
if (!orderId) throw new Error("usage: tmp-repair-trial.ts <orderId> [limit]");
const limit = Number(limitArg ?? 8);
const db = await getDb();
const settings = await loadSettings(db);
if (process.env.NO_BODY) settings.qa.repairBodySkin = false;
const only = process.env.IDS ? new Set(process.env.IDS.split(",").map(Number)) : null;
const client = makeClient(settings);
const outDir = join("out/order-test", "repair-trial", orderId);
await mkdir(outDir, { recursive: true });

const [main] = await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId));
if (!main) throw new Error("no profile");
const sheets = (main.sheets ?? {}) as Partial<Record<AgeStage, { path: string }>>;

const rows = await db.select().from(sceneRenders).where(and(eq(sceneRenders.orderId, orderId), eq(sceneRenders.status, "failed_qa"))).orderBy(desc(sceneRenders.id)).limit(400);
const seen = new Set<string>();
let n = 0;
for (const r of rows) {
  if (n >= limit) break;
  const qa = r.qaScores as unknown as QaScores | null;
  const inputs = r.inputs as Record<string, unknown>;
  if (only && !only.has(r.id)) continue;
  if (!r.outputPath || !existsSync(r.outputPath) || inputs.standIn || seen.has(r.instanceId)) continue;
  if (!isRepairable(qa, { pass: false, reasons: (r.qaReason ?? "").split("; "), score: qa?.vision?.overall ?? 0 }, settings.qa)) continue;
  seen.add(r.instanceId);
  n++;
  const [inst] = await db.select().from(instances).where(eq(instances.id, r.instanceId));
  const [scene] = await db.select().from(scenes).where(eq(scenes.id, inst!.sceneId));
  const original = await readFile(scene!.originalPath);
  const hair = join(STORAGE_ROOT, "orders", orderId, "masks", `${r.instanceId}-hair.png`);
  const mask = await readFile(inputs.longHair && existsSync(hair) ? hair : inst!.maskPath);
  const box = inputs.cropBox as { left: number; top: number; width: number; height: number; ratio: string };
  const raw = await readFile(r.outputPath);
  const comp = await composite(original, raw, mask, box as never, settings, { matchSkin: true, repair: repairOpts(settings.qa) });
  if (!comp.ok) { console.log(`#${r.id} ${r.instanceId}: composite failed ${comp.reason}`); continue; }
  const m = await readMaskBinary(mask, settings.masking.maskThreshold);
  const cm = cropBinary(m.bin, m.width, box as never);
  const [origCrop, after] = await Promise.all([extractPng(original, box as never), extractPng(comp.image, box as never)]);
  const seam = await seamDelta(after, cm, box.width, box.height, settings.masking);
  const stage = (inputs.ageStage as AgeStage) ?? "child";
  const sheet = await readFile((sheets[stage] ?? sheets.child)!.path);
  const j = await visionJudge(client, { sheet, originalCrop: origCrop, editedCrop: after, featureCard: main.featureCard as unknown as FeatureCard, view: String(inputs.view) }, settings);
  const pass = j.result.pass && j.result.overall >= settings.qa.visionScoreMin && seam <= settings.qa.seamDeltaMax;
  console.log(`#${r.id} ${scene!.id.split("-").pop()} ${r.instanceId}\n  before: seam ${qa!.seamDelta.toFixed(1)}, judge ${qa!.vision!.overall} "${qa!.vision!.reason}"\n  after:  seam ${seam.toFixed(1)}, judge ${j.result.overall} pass=${j.result.pass} "${j.result.reason}"  body-skin shift ${JSON.stringify(comp.bodySkin?.shift?.map((v) => +v.toFixed(1)) ?? null)}\n  => ${pass ? "PASS" : "still fails"} ($${j.costUsd.toFixed(4)})`);
  const before = r.compositePath && existsSync(r.compositePath) ? await readFile(r.compositePath) : origCrop;
  const H = 700;
  const tiles = await Promise.all([before, after].map((b) => sharp(b).resize({ height: H }).png().toBuffer()));
  const widths = await Promise.all(tiles.map(async (t) => (await sharp(t).metadata()).width!));
  await sharp({ create: { width: widths[0]! + widths[1]! + 12, height: H, channels: 3, background: "#fff" } })
    .composite([{ input: tiles[0]!, left: 0, top: 0 }, { input: tiles[1]!, left: widths[0]! + 12, top: 0 }])
    .png().toFile(join(outDir, `${r.id}${process.env.NO_BODY ? "-nobody" : ""}-${pass ? "pass" : "fail"}.png`));
}
console.log(`tried ${n}`);
process.exit(0);
