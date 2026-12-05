// One-off: Al Nassr Dream texts after the art fixes (friendly cup on p34, handshake on p36), then publish.
import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { storyPages, storyTexts } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { saveText } from "../src/stories/content";
import { publish } from "../src/stories/versions";
const sid = "al-nassr-dream-1d4bd5";
const T: Record<number, string> = {
  30: "In the 72nd minute,\nCristiano scored the equalizer.\nThe whole stadium jumped and roared.",
  32: "Then the coach looked\nat {saleh} and said,\n“{saleh}, you’re in.”",
  34: "In the 89th minute,\nCristiano ran down the wing\nand passed the ball to {saleh}.",
  36: "{saleh} struck a perfect volley\ninto the corner.\nGOAL! The stadium erupted.",
};
const db = await getDb();
const ctx = { db, settings: await loadSettings(db), actor: "claude (Al Nassr story)" };
for (const [n, text] of Object.entries(T)) {
  const [p] = await db.select().from(storyPages).where(and(eq(storyPages.storyId, sid), eq(storyPages.number, +n)));
  const ts = await db.select().from(storyTexts).where(eq(storyTexts.pageId, p!.id));
  if (ts.length !== 1) throw new Error(`p${n}: ${ts.length} texts`);
  await saveText(ctx as never, sid, { id: ts[0]!.id, pageId: p!.id, style: ts[0]!.style, text });
}
console.log(await publish(ctx as never, sid, "Line breaks on p30-p36."));
process.exit(0);
