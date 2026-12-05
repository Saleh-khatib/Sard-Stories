// One-off: World Cup Dream v20 = v19 + Ayah fixes (MBAPPE p51, Haaland p47, real Jordan crests). Each fixed page is
// written over its working page through replacePage (same size, so zones stay) and the story is published.
// usage: tmp-wc-v20.ts "N=path;N=path;..." "note"
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { storyPages } from "../src/db/schema";
import { replacePage } from "../src/stories/content";
import { publish } from "../src/stories/versions";
import { loadSettings } from "../src/settings/load";

const [list, note] = process.argv.slice(2) as [string, string];
const storyId = process.env.STORY ?? "world-cup-dream-68e198";
const db = await getDb();
const settings = await loadSettings(db);
const ctx = { db, settings, actor: process.env.ACTOR ?? "claude (Ayah fixes)" };
for (const item of list.split(";").filter(Boolean)) {
  const [n, path] = item.split("=") as [string, string];
  const [p] = await db.select().from(storyPages).where(and(eq(storyPages.storyId, storyId), eq(storyPages.number, Number(n))));
  if (!p) throw new Error(`no page ${n}`);
  const r = await replacePage(ctx, storyId, p.id, await readFile(path));
  if (!r.keptZones) throw new Error(`page ${n}: size changed, zones dropped`);
  console.log(`page ${n} replaced`);
}
console.log(await publish(ctx, storyId, note));
process.exit(0);
