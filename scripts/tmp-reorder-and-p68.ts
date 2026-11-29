// One-off: (1) page 68 becomes the original PDF's last page rendered at 4096 px with its own text (the app's text
// boxes on it are removed so nothing doubles); (2) the shooting picture (49) moves to the scoring slot (59) and the
// pictures 51, 53, 55, 57, 59 each move one slot earlier. Prints old -> new page numbers for every moved page id.
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { asc, eq } from "drizzle-orm";
import { storyPages, storyTexts } from "../src/db/schema";
import { storyCtx } from "../src/server/story-http";
import { deleteText, reorderPages, replacePage } from "../src/stories/content";
const S = "world-cup-dream-68e198";
const ctx = await storyCtx();
const pages = await ctx.db.select().from(storyPages).where(eq(storyPages.storyId, S)).orderBy(asc(storyPages.number));
const byNum = new Map(pages.map((p) => [p.number, p.id]));
const p68 = byNum.get(68)!;
await replacePage(ctx, S, p68, await readFile("out/p68-pdf-full.png"));
for (const t of await ctx.db.select().from(storyTexts).where(eq(storyTexts.pageId, p68))) { await deleteText(ctx, S, t.id); console.log("removed text", t.id, JSON.stringify(t.text.slice(0, 40))); }
const seq = pages.map((p) => p.number);
const move: Record<number, number> = { 49: 51, 51: 53, 53: 55, 55: 57, 57: 59, 59: 49 }; // new slot -> old page
const order = seq.map((n) => byNum.get(move[n] ?? n)!);
await reorderPages(ctx, S, order);
const after = await ctx.db.select().from(storyPages).where(eq(storyPages.storyId, S));
for (const p of after) { const old = pages.find((x) => x.id === p.id)!.number; if (old !== p.number) console.log(`page ${old} -> ${p.number}`); }
process.exit(0);
