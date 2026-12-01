// One-off: change the shirt number on an order's finished pages (a customer edit), keeping everything else as painted.
// Each page's latest finished picture is the base; only its number art-text zones (template is digits) are re-painted
// to NUMBER through the normal pipeline (crop, model, feathered composite, OCR read-back). The result is saved as a
// new file and a new scene_results row, so the earlier page stays on disk and in history.
// usage: tmp-shirt-number.ts ORDER_ID NUMBER PAGE...
import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq, inArray, like } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { dbRecorder } from "../src/db/recorder";
import { childProfiles, instances, orders, sceneResults } from "../src/db/schema";
import { makeClient } from "../src/pipeline/genai";
import type { InstanceDef } from "../src/pipeline/render";
import { runScene } from "../src/pipeline/scene";
import type { FeatureCard } from "../src/pipeline/sheet";
import { limiter } from "../src/pipeline/studio";
import { loadSettings } from "../src/settings/load";

const [orderId, num, ...pages] = process.argv.slice(2) as [string, string, ...string[]];
if (!/^\d+$/.test(num ?? "") || !pages.length) throw new Error("usage: ORDER_ID NUMBER PAGE...");
const db = await getDb();
const settings = await loadSettings(db);
const client = makeClient(settings);
const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
if (!order?.storyId) throw new Error("order not found");
const profiles = await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId));
const schedule = limiter(settings.generation.concurrency);

await Promise.all(pages.map(async (page) => {
  const sceneId = `${order.storyId}-v${order.storyVersion}-p${page}`;
  const [cur] = await db.select().from(sceneResults).where(and(eq(sceneResults.orderId, orderId), eq(sceneResults.sceneId, sceneId), eq(sceneResults.status, "done"))).orderBy(desc(sceneResults.id)).limit(1);
  if (!cur?.path) throw new Error(`p${page}: no finished page`);
  // ZONES=id,... borrows number zones by id from any scene (e.g. one the story's earlier version had); same page size required.
  const zones = process.env.ZONES
    ? (await db.select().from(instances).where(inArray(instances.id, process.env.ZONES.split(",")))).filter((z) => /^\d+$/.test(z.newWordsTemplate ?? ""))
    : (await db.select().from(instances).where(and(eq(instances.sceneId, sceneId), eq(instances.kind, "art_text"), like(instances.newWordsTemplate, "%")))).filter((z) => /^\d+$/.test(z.newWordsTemplate ?? "") && (!process.env.ONLY || process.env.ONLY.split(",").includes(z.id)));
  if (!zones.length) throw new Error(`p${page}: no number zones`);
  const profile = profiles.find((p) => p.slotKey === zones[0]!.slotKey) ?? profiles[0]!;
  const person = { sheets: {}, featureCard: profile.featureCard as unknown as FeatureCard, child: { name: profile.name, gender: profile.gender, tag: profile.slotKey } };
  // The page shows the order's old number (the zone's template), which becomes NUMBER.
  const defs: InstanceDef[] = await Promise.all(zones.map(async (z) => ({ id: z.id, kind: "art_text" as const, view: z.view, ageStage: z.ageStage, mask: await readFile(z.maskPath), originalWords: z.newWordsTemplate!, newWordsTemplate: num, person })));
  const original = await readFile(cur.path);
  const out = await runScene(
    { client, settings, schedule, ...person, recorder: dbRecorder(db, orderId), outDir: join("out/order-test/shirt-number", orderId, `p${page}`) },
    { id: sceneId, original, instances: defs, fixedMasks: [] },
  );
  const path = join("storage/orders", orderId, "scenes", `${sceneId}-n${num}${process.env.SUFFIX ?? ""}.png`); // SUFFIX keeps a second pass from overwriting the first
  await writeFile(path, out.image);
  await db.insert(sceneResults).values({ orderId, sceneId, status: out.status === "done" ? "done" : "flagged", path, flaggedInstances: out.flagged, costUsd: out.costUsd, outsideUnionIdentical: out.outsideUnionIdentical, createdAt: new Date().toISOString() });
  console.log(`p${page}: ${out.status} ${defs.length} zone(s) $${out.costUsd.toFixed(3)} outside-identical=${out.outsideUnionIdentical} ${path}${out.flagged.length ? ` ${JSON.stringify(out.flagged)}` : ""}`);
}));
process.exit(0);
