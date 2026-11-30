// One-off: remake one child's teen sheet from the child sheet, keeping the child's own haircut and face shape.
// Writes candidates to out/order-test/<dir>/ only; installs nothing.
// usage: ORDER_ID SLOT OUT_DIR N "hair style" "features"
import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { childProfiles } from "../src/db/schema";
import { buildAgeSheet } from "../src/pipeline/agesheet";
import { makeClient } from "../src/pipeline/genai";
import type { FeatureCard } from "../src/pipeline/sheet";
import { loadSettings } from "../src/settings/load";

const [orderId, slot, outDir, n, hair, features] = process.argv.slice(2) as [string, string, string, string, string, string];
const db = await getDb();
const s = await loadSettings(db);
// The general prompt asks for "a hair style that suits the age"; here the haircut must stay the child's own.
s.prompts.ageSheet = s.prompts.ageSheet.replace("a hair style that suits the age", "EXACTLY the same haircut as in image 1 ({hair_style}), only grown to fit an older head");
const [p] = await db.select().from(childProfiles).where(and(eq(childProfiles.orderId, orderId), eq(childProfiles.slotKey, slot)));
const card = { ...(p!.featureCard as unknown as FeatureCard), hairStyle: hair, notableFeatures: [features] };
const base = await readFile(p!.sheets.child!.path);
const client = makeClient(s);
for (let i = 1; i <= Number(n); i++) {
  const img = await buildAgeSheet(client, s, base, card, "teen", (f) => f());
  await writeFile(`${outDir}/teen-cand-${i}.png`, img.png);
  console.log(`cand ${i}: ${img.width}x${img.height} $${img.costUsd.toFixed(3)}`);
}
process.exit(0);
