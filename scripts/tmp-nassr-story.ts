// One-off: make "Al Nassr Dream" (38 pages) as a copy of World Cup Dream: keep the opening, then the academy, the
// first-team call-up, Cristiano, the friendly against Inter Miami and Messi, the winning goal. Texts rewritten; the
// shirt number 26 becomes 9. The art is repainted afterwards (Al Nassr / Inter Miami kits). usage: tmp-nassr-story.ts
import "dotenv/config";
import { execSync } from "node:child_process";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { instances, scenes, storyPages, storyTexts } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { deletePage, saveText } from "../src/stories/content";
import { duplicate } from "../src/stories/versions";

const SRC = "world-cup-dream-68e198";
// World Cup page numbers kept, in their new order (1..38).
const KEEP = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 33, 34, 39, 40, 43, 44, 49, 50, 51, 52, 55, 56, 59, 60, 63, 64, 65, 66, 67, 68];
// New texts by WORLD CUP page number (the text page keeps its box and style).
const TEXT: Record<number, string> = {
  14: "They took {saleh} to the Al Nassr academy,\nwhere coaches welcomed {saleh.him} kindly.",
  34: "{saleh} won tournaments and lifted trophies with the academy.\nAs the years passed, {saleh.he} grew taller, stronger, and wiser.",
  40: "One day, {saleh} got a call.\n{saleh.He} was chosen for Al Nassr’s first team, the youngest\never called up.",
  44: "In the locker room, Cristiano Ronaldo smiled and said,\n“Welcome, {saleh}. Keep working hard.”\n{saleh} felt ready and proud.",
  50: "Then came a big friendly: Al Nassr against Inter Miami.\nThe stadium was loud and full of energy.",
  52: "{saleh} watched from the bench.\nIn the 32nd minute,\nLionel Messi scored for Inter Miami.",
  56: "In the 72nd minute, Cristiano scored the equalizer.\nThen the coach looked at {saleh}\nand said, “{saleh}, you’re in.”",
  60: "In the 89th minute, Cristiano passed to {saleh}, who struck\na perfect volley into the corner. GOAL! The stadium erupted.",
  64: "The final whistle blew. Al Nassr won!\nThe whole team lifted {saleh} high\nas they celebrated together.",
  66: "Cristiano hugged {saleh} and said, “I’m proud of you.\nKeep working hard on your talent,\nand one day you’ll be the best.”",
};

const db = await getDb();
const ctx = { db, settings: await loadSettings(db), actor: "script" };
execSync(`sqlite3 storage/app.sqlite ".backup storage/app.sqlite.before-nassr-story.bak"`);

const { id } = await duplicate(ctx as never, SRC, "Al Nassr Dream");
console.log("story", id);
const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, id));
if (pages.length !== 68) throw new Error(`copy has ${pages.length} pages`);
const byOld = new Map(pages.map((p) => [p.number, p]));

for (const [oldN, text] of Object.entries(TEXT)) {
  const p = byOld.get(+oldN)!;
  const ts = await db.select().from(storyTexts).where(eq(storyTexts.pageId, p.id));
  if (ts.length !== 1) throw new Error(`p${oldN}: ${ts.length} texts`);
  await saveText(ctx as never, id, { id: ts[0]!.id, pageId: p.id, style: ts[0]!.style, text });
}
for (const p of pages) if (!KEEP.includes(p.number)) await deletePage(ctx as never, id, p.id);

// Shirt number 26 -> 9 on the kept pages.
const left = await db.select().from(storyPages).where(eq(storyPages.storyId, id));
const sc = await db.select().from(scenes).where(and(inArray(scenes.storyPageId, left.map((p) => p.id)), isNull(scenes.storyVersionId)));
const nums = (await db.select().from(instances).where(inArray(instances.sceneId, sc.map((s) => s.id)))).filter((i) => i.kind === "art_text" && i.newWordsTemplate === "26");
await db.update(instances).set({ newWordsTemplate: "9" }).where(inArray(instances.id, nums.map((i) => i.id)));
console.log("pages", left.length, "numbers 26->9:", nums.length);
process.exit(0);
