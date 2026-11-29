// One-off: move people's current sheets to the history and make new ones now (in-process, not approved).
import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { childProfiles, type AgeStage } from "../src/db/schema";
import { ensureSheets } from "../src/orders/service";
import { makeClient } from "../src/pipeline/genai";
import { loadSettings } from "../src/settings/load";
const [orderId, ...tags] = process.argv.slice(2) as [string, ...string[]];
const db = await getDb();
const settings = await loadSettings(db);
const client = makeClient(settings);
for (const tag of tags) {
  const [p] = await db.select().from(childProfiles).where(and(eq(childProfiles.orderId, orderId), eq(childProfiles.slotKey, tag)));
  const at = new Date().toISOString();
  const moved = Object.entries(p!.sheets ?? {}).map(([stage, r]) => ({ stage: stage as AgeStage, path: r!.path, costUsd: r!.costUsd, version: r!.version ?? 1, approved: r!.approved, replacedAt: at }));
  await db.update(childProfiles).set({ sheets: {}, sheetHistory: [...(p!.sheetHistory ?? []), ...moved] }).where(eq(childProfiles.id, p!.id));
}
await Promise.all(tags.map((tag) => ensureSheets({ db, client, settings, orderId, tag })));
for (const tag of tags) {
  const [p] = await db.select().from(childProfiles).where(and(eq(childProfiles.orderId, orderId), eq(childProfiles.slotKey, tag)));
  console.log(tag, JSON.stringify(p!.sheets));
}
process.exit(0);
