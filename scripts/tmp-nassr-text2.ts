// One-off: better line breaks for the Al Nassr Dream texts (no orphan words, p32 keeps its size), then publish.
import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { storyPages, storyTexts } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { saveText } from "../src/stories/content";
import { publish } from "../src/stories/versions";
const sid = "al-nassr-dream-1d4bd5";
const T: Record<number, string> = {
  14: "They took {saleh} to Al Nassr’s academy,\nwhere coaches welcomed {saleh.him} kindly.",
  20: "{saleh} won tournaments and lifted trophies.\nAs the years passed, {saleh.he} grew taller, stronger, and wiser.",
  22: "One day, {saleh} got a call.\n{saleh.He} was chosen for Al Nassr’s first team,\nthe youngest ever called up.",
  24: "In the locker room, Cristiano smiled and said,\n“Welcome, {saleh}. Keep working hard.”\n{saleh} felt ready and proud.",
  30: "Cristiano equalized in the 72nd minute.\nThen the coach looked at {saleh}\nand said, “{saleh}, you’re in.”",
  32: "In the 89th minute, Cristiano passed to {saleh},\nwho struck a perfect volley into the corner.\nGOAL! The stadium erupted.",
  36: "Cristiano hugged {saleh} and said,\n“I’m proud of you.\nKeep working hard on your talent,\nand one day you’ll be the best.”",
};
const db = await getDb();
const ctx = { db, settings: await loadSettings(db), actor: "claude (Al Nassr story)" };
for (const [n, text] of Object.entries(T)) {
  const [p] = await db.select().from(storyPages).where(and(eq(storyPages.storyId, sid), eq(storyPages.number, +n)));
  const ts = await db.select().from(storyTexts).where(eq(storyTexts.pageId, p!.id));
  if (ts.length !== 1) throw new Error(`p${n}: ${ts.length} texts`);
  await saveText(ctx as never, sid, { id: ts[0]!.id, pageId: p!.id, style: ts[0]!.style, text });
}
console.log(await publish(ctx as never, sid, "Saudi flag on p5 (real flag mapped onto the waving one); empty cover number zone removed; better line breaks on p14-p36."));
process.exit(0);
