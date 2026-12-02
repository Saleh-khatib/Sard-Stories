import "dotenv/config";
import { eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { storyTexts } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { deleteText, saveText } from "../src/stories/content";
const sid = "dana-and-the-stolen-christmas-st-de863f";
const db = await getDb();
const ctx = { db, settings: await loadSettings(db) };
const get = async (id: string) => (await db.select().from(storyTexts).where(eq(storyTexts.id, id)))[0]!;
// p21: the title was two overlapping blocks ("The elves were worried, the" + "reindeer were"): one block across both.
const a = await get("text-4ac85a79"), b = await get("text-67d926a7");
const x0 = a.box!.x, x1 = b.box!.x + b.box!.w, y0 = Math.min(a.box!.y, b.box!.y), y1 = Math.max(a.box!.y + a.box!.h, b.box!.y + b.box!.h);
await saveText(ctx, sid, { id: a.id, pageId: a.pageId, style: a.style, text: `${a.text} ${b.text}`, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
await deleteText(ctx, sid, b.id);
// p47: "High above them ... glass clock." wraps onto "Its hands stood still ...": one block of two lines with room for both.
const c = await get("text-fc1589ab"), d = await get("text-64732198"), e = await get("text-355bcd1c");
const top = c.box!.y, bottom = e.box!.y - 6;
await saveText(ctx, sid, { id: c.id, pageId: c.pageId, style: c.style, text: `${c.text}\n${d.text}`, box: { x: c.box!.x, y: top, w: c.box!.w, h: bottom - top } });
await deleteText(ctx, sid, d.id);
for (const id of [a.id, c.id]) { const t = await get(id); console.log(id, JSON.stringify(t.text), JSON.stringify(t.box)); }
process.exit(0);
