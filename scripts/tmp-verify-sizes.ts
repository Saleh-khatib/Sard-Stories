/* eslint-disable @typescript-eslint/no-explicit-any -- one-off script */
import { eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { castMembers, storyPages, storyTexts } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { fontMetrics } from "../src/server/fonts";
import { fitStyled, lookOf, pxPerMm } from "../src/stories/text-style";
import { renderTokens } from "../src/stories/tokens";
import { previewGender } from "../src/stories/characters";
const id = process.argv[2]!;
const db = await getDb(); const settings = await loadSettings(db);
const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, id));
const people = (await db.select().from(castMembers).where(eq(castMembers.storyId, id))).filter((c: any) => !c.parentId) as any[];
const drawn = Object.fromEntries(people.map((c) => [c.tag, { name: c.name, gender: previewGender(c) }]));
const size = { widthMm: 300, heightMm: 300, spineMm: 0 };
let full = 0; const less: string[] = [];
for (const t of await db.select().from(storyTexts).where(eq(storyTexts.storyId, id)) as any[]) {
  if (!t.box) continue;
  const p = pages.find((x: any) => x.id === t.pageId)!; const st = lookOf(settings.text.styles, t);
  const f = (await fontMetrics(st.font!))!;
  const r = fitStyled(renderTokens(t.text, drawn), t.box, st, f.measure, pxPerMm(p as any, size));
  const pct = (100 * r.size) / r.target!;
  if (pct > 99.5) full++; else less.push(`p${p.number} ${pct.toFixed(1)}% ${JSON.stringify(t.text.slice(0, 40))}`);
}
console.log(`${full} texts at 100% of the PDF size`); less.forEach((l) => console.log(l));
process.exit(0);
