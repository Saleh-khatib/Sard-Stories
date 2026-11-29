// One-off: change the words of one text block (keeps page, box and look). usage: STORY_ID TEXT_ID 'new text with \n'
import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { storyTexts } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { saveText } from "../src/stories/content";
const [sid, id, text] = process.argv.slice(2) as [string, string, string];
const db = await getDb();
const [t] = await db.select().from(storyTexts).where(and(eq(storyTexts.id, id), eq(storyTexts.storyId, sid)));
if (!t) throw new Error("no text");
await saveText({ db, settings: await loadSettings(db) }, sid, { id, pageId: t.pageId, style: t.style, text: text.replace(/\\n/g, "\n") });
console.log(JSON.stringify(t.text), "->", JSON.stringify(text.replace(/\\n/g, "\n")));
process.exit(0);
