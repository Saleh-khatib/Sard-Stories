// One-off: re-pair the France-final texts and pictures of World Cup Dream (approved by Saleh): join the split
// sentence on p52, move each later text one text page up (box scaled to the new page, font and look kept),
// split the closing sentence onto p66, and swap pictures 59 and 61.
import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { storyPages, storyTexts } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { deleteText, reorderPages, saveText } from "../src/stories/content";
import type { Ctx } from "../src/stories/versions";

const SID = "world-cup-dream-68e198";
const db = await getDb();
const ctx: Ctx = { db, settings: await loadSettings(db) };
const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, SID));
const pg = (n: number) => { const p = pages.find((x) => x.number === n); if (!p) throw new Error(`page ${n}`); return p; };
const textOn = async (n: number) => { const r = await db.select().from(storyTexts).where(and(eq(storyTexts.storyId, SID), eq(storyTexts.pageId, pg(n).id))); if (r.length !== 1) throw new Error(`page ${n} has ${r.length} texts`); return r[0]!; };
const scaled = (b: NonNullable<typeof storyTexts.$inferSelect.box>, from: number, to: number) => { const k = pg(to).width / pg(from).width; return { x: Math.round(b.x * k), y: Math.round(b.y * k), w: Math.round(b.w * k), h: Math.round(b.h * k) }; };

// Read everything first, so nothing changes if a page is not as expected.
const t52 = await textOn(52), t54 = await textOn(54), t56 = await textOn(56), t58 = await textOn(58), t60 = await textOn(60), t62 = await textOn(62), t64 = await textOn(64), t66 = await textOn(66);
if (!t52.text.endsWith("In the 32nd minute,") || !t54.text.startsWith("Kylian Mbappé")) throw new Error("p52/p54 are not the split sentence");
const [cheers, smiled] = [t66.text.slice(0, t66.text.indexOf("{saleh} smiled")).trim(), t66.text.slice(t66.text.indexOf("{saleh} smiled")).trim()];
if (!cheers || !smiled.startsWith("{saleh} smiled")) throw new Error("p66 text not as expected");

// 1. The split sentence back together on p52 (two lines: the box grows downwards from its centre to fit them).
const b52 = t52.box!;
await saveText(ctx, SID, { id: t52.id, pageId: pg(52).id, style: t52.style, text: `${t52.text}\nKylian Mbappé scored for France.`, box: { x: b52.x, y: b52.y - Math.round(b52.h / 2), w: b52.w, h: b52.h * 2 } });
await deleteText(ctx, SID, t54.id);
// 2. Each later text one text page up, so it faces its picture.
for (const [t, from, to] of [[t56, 56, 54], [t58, 58, 56], [t60, 60, 58], [t62, 62, 60], [t64, 64, 62]] as const) {
  await saveText(ctx, SID, { id: t.id, pageId: pg(to).id, style: t.style, text: t.text, box: scaled(t.box!, from, to) });
}
// 3. Mbappé's congratulations faces the handshake (p64); the closing sentence stays on p66 next to the ending.
await saveText(ctx, SID, { id: t66.id, pageId: pg(64).id, style: t66.style, text: cheers.replace(/\n$/, ""), box: scaled(t66.box!, 66, 64) });
await saveText(ctx, SID, { pageId: pg(66).id, style: t66.style, text: smiled, plainNames: t66.plainNames, box: t66.box, look: t66.look });
// 4. Pictures 59 and 61 swap places (the 89th-minute assist before the goal).
const order = [...pages].sort((a, b) => a.number - b.number).map((p) => p.id);
const i59 = order.indexOf(pg(59).id), i61 = order.indexOf(pg(61).id);
[order[i59], order[i61]] = [order[i61]!, order[i59]!];
await reorderPages(ctx, SID, order);

for (const r of (await db.select({ n: storyPages.number, t: storyTexts.text, box: storyTexts.box }).from(storyTexts).innerJoin(storyPages, eq(storyPages.id, storyTexts.pageId)).where(eq(storyTexts.storyId, SID))).filter((r) => r.n >= 50 && r.n <= 66).sort((a, b) => a.n - b.n)) {
  console.log(r.n, JSON.stringify(r.box), r.t.replace(/\n/g, " / "));
}
const after = await db.select().from(storyPages).where(eq(storyPages.storyId, SID));
console.log("p59 is now", after.find((p) => p.number === 59)!.id, "p61 is now", after.find((p) => p.number === 61)!.id);
process.exit(0);
