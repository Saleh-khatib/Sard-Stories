/* eslint-disable @typescript-eslint/no-explicit-any -- one-off script */
// One-off: grow a story's text boxes so its texts set at the designer's size (no shrink) with the drawn names,
// and so the longest-name test fits by widening inside the safe area, then by an extra line where nothing is hit.
// Usage: tsx scripts/tmp-fit-boxes.ts <storyId> [--apply]
import { eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { castMembers, storyPages, storyTexts, stories } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { fontMetrics } from "../src/server/fonts";
import { lookOf, pxPerMm, styleSizePx } from "../src/stories/text-style";
import { wrapLines } from "../src/stories/text-fit";
import { renderTokens, usesSlot } from "../src/stories/tokens";
import { longestNameFor, previewGender } from "../src/stories/characters";

const [storyId, flag] = process.argv.slice(2);
const db = await getDb();
const settings = await loadSettings(db);
const [story] = await db.select().from(stories).where(eq(stories.id, storyId!));
const ss = typeof story!.settings === "string" ? JSON.parse(story!.settings) : story!.settings;
const size = { widthMm: ss.pageWidthMm, heightMm: ss.pageHeightMm, spineMm: ss.spineMm ?? 0 };
const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId!));
const texts = await db.select().from(storyTexts).where(eq(storyTexts.storyId, storyId!));
const people = (await db.select().from(castMembers).where(eq(castMembers.storyId, storyId!))).filter((c: any) => !c.parentId) as any[];
const longest = settings.stories.longestName, safeMm = settings.stories.textSafeMm;
const drawn = Object.fromEntries(people.map((c) => [c.tag, { name: c.name, gender: previewGender(c) }]));
const genders = [...new Set(people.flatMap((c) => c.allowedGenders))] as ("boy" | "girl")[];
const longSlots = (g: "boy" | "girl") => Object.fromEntries(people.map((c) => [c.tag, { name: longestNameFor(longest, c), gender: c.allowedGenders.includes(g) ? g : previewGender(c) }]));

type Box = { x: number; y: number; w: number; h: number };
const hit = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const out: { id: string; page: number; text: string; from: Box; to: Box; note: string }[] = [];
const aligns = new Map<string, string>();
const boxes = new Map(texts.filter((t: any) => t.box).map((t: any) => [t.id, { ...t.box } as Box]));

for (const t of texts as any[]) {
  if (!t.box) continue;
  const p = pages.find((x: any) => x.id === t.pageId)!;
  const style = lookOf(settings.text.styles, t);
  if (!style.font) continue;
  const font = (await fontMetrics(style.font))!;
  const s = styleSizePx(style, pxPerMm(p as any, size)), lh = style.lineHeight;
  const m = font.measure;
  const b = { ...t.box } as Box;
  let cx = b.x + b.w / 2; const cy = b.y + b.h / 2;
  const notes: string[] = [];
  // 1. The drawn names at the designer's size: the box keeps its width and wrapping, gains the line height it lacks.
  const shown = renderTokens(t.text, drawn);
  // The designer's line count, from the PDF box height: (n - 1) line steps plus about one letter height.
  const designed = Math.max(1, Math.round((t.box.h - s) / (s * lh)) + 1, shown.split("\n").length);
  const mxS = safeMm * pxPerMm(p as any, size);
  const loS = Math.min(b.x, mxS), hiS = Math.max(b.x + b.w, p.width - mxS);
  const roomW = hiS - loS;
  // Where a box of width w sits: on its alignment's anchor, moved inward only as far as the page needs.
  const xFor = (w: number, from: Box) => { const c = from.x + from.w / 2; const x = style.align === "left" ? from.x : style.align === "right" ? from.x + from.w - w : c - w / 2; return Math.min(Math.max(x, loS), hiS - w); };
  const keeps = (w: number) => { const ls = wrapLines(shown, w, s, m); return ls.length <= designed && ls.every((l) => m(l, s) <= w + 1e-6); };
  if (!keeps(b.w)) {
    let w = b.w; while (w < roomW && !keeps(w)) w += 2;
    if (!keeps(w)) notes.push(`does not keep its ${designed} line(s) at full size even across the safe area`);
    else notes.push(`wider to keep ${designed} line(s) at full size`);
    b.x = xFor(w, b); b.w = w;
  }
  // A text that cannot keep its lines at full size keeps them a touch smaller, rather than gaining a line.
  const lines = keeps(b.w) ? wrapLines(shown, b.w, s, m) : Array(designed).fill("");
  const needH = Math.ceil(lines.length * s * lh + 2);
  if (needH > b.h) { b.h = needH; notes.push(`height for ${lines.length} line(s) at full size`); }
  cx = b.x + b.w / 2;
  // 2. The longest-name test: wider first (inside the safe area), then one more line, at the full size.
  if (people.some((c) => usesSlot(t.text, c.tag))) {
    const mx = safeMm * pxPerMm(p as any, size), my = (safeMm * p.height) / size.heightMm;
    const lo = Math.min(b.x, mx), hiX = Math.max(b.x + b.w, p.width - mx);
    // Centred text keeps its centre and left or right text its edge: a long name grows the box only away from it.
    const keepAnchor = (w: number, from: Box) => style.align === "left" ? from.x : style.align === "right" ? from.x + from.w - w : from.x + from.w / 2 - w / 2;
    // Centred text pressed against one side: anchor it on that side instead, so a long name grows into the open side.
    if (style.align === "center") {
      const sym = 2 * Math.min(cx - lo, hiX - cx);
      const paras0 = wrapLines(shown, b.w, s, m).length;
      const needFor = (long: string) => { for (let ww = b.w; ww <= hiX - lo; ww += 4) { const ls = wrapLines(long, ww, s, m); if (ls.length <= paras0 && ls.every((l) => m(l, s) <= ww)) return ww; } return Infinity; };
      const need = Math.max(...genders.map((g) => needFor(renderTokens(t.text, longSlots(g)))));
      if (need > sym && need !== Infinity) {
        const side = hiX - b.x >= need ? "left" : b.x + b.w - lo >= need ? "right" : null;
        if (side) { (style as any).align = side; aligns.set(t.id, side); notes.push(`anchored ${side} so a long name grows into open space`); }
      }
    }
    const maxW2 = style.align === "left" ? hiX - b.x : style.align === "right" ? b.x + b.w - lo : 2 * Math.min(cx - lo, hiX - cx);
    for (const g of genders) {
      const long = renderTokens(t.text, longSlots(g));
      // Lines the drawn text has: the long text should keep them, so it needs each paragraph's widest line.
      const paras = wrapLines(shown, b.w, s, m).length;
      let w = b.w;
      const fitsIn = (w: number, h: number, sz: number) => { const ls = wrapLines(long, w, sz, m); return ls.length * sz * lh <= h + 1e-6 && ls.every((l) => m(l, sz) <= w + 1e-6); };
      if (fitsIn(w, b.h, s)) continue;
      // Widen to keep the same number of lines at full size.
      let need = w;
      for (let ww = w; ww <= maxW2; ww += 4) if (wrapLines(long, ww, s, m).length <= paras && fitsIn(ww, b.h, s)) { need = ww; break; } else need = Infinity;
      if (need !== Infinity && need !== w) { w = need; notes.push(`wider for a ${longest.length}-letter name`); }
      else if (need === Infinity) {
        w = Math.max(b.w, Math.floor(maxW2));
        if (!fitsIn(w, b.h, s)) {
          const n = wrapLines(long, w, s, m).length;
          const h = Math.ceil(n * s * lh + 2);
          const tall = { x: keepAnchor(w, b), y: cy - h / 2, w, h };
          const clash = (texts as any[]).some((x) => x.id !== t.id && x.box && x.pageId === t.pageId && hit(tall, x.box));
          if (!clash && tall.y >= Math.min(b.y, my) && tall.y + h <= Math.max(b.y + b.h, p.height - my)) { b.h = h; notes.push(`room for ${n} lines with a ${longest.length}-letter name`); }
          else notes.push(`long name still shrinks (${clash ? "a neighbour is in the way" : "no room on the page"})`);
          if (w !== b.w) notes.push(`widest the safe area allows`);
        }
      }
      // Re-anchor the wider box on its alignment.
      if (w !== b.w) { b.x = keepAnchor(w, b); b.w = w; }
    }
  }
  b.y = cy - b.h / 2;
  const r = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) };
  if (r.x !== t.box.x || r.y !== t.box.y || r.w !== t.box.w || r.h !== t.box.h) {
    boxes.set(t.id, r);
    out.push({ id: t.id, page: p.number, text: t.text.slice(0, 40).replace(/\n/g, " / "), from: t.box, to: r, note: [...new Set(notes)].join("; ") });
  }
}
out.sort((a, b) => a.page - b.page);
for (const o of out) console.log(`p${o.page} ${JSON.stringify(o.text)} ${o.from.w}x${o.from.h} -> ${o.to.w}x${o.to.h} ${o.note}`);
console.log(`${out.length} boxes change`);
// Boxes that now overlap a neighbour they did not overlap before.
const orig = new Map((texts as any[]).filter((t) => t.box).map((t) => [t.id, t.box as Box]));
const all = (texts as any[]).filter((t) => t.box);
for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
  const a = all[i], b = all[j];
  if (a.pageId !== b.pageId) continue;
  if (hit(boxes.get(a.id)!, boxes.get(b.id)!) && !hit(orig.get(a.id)!, orig.get(b.id)!)) console.log(`CLASH p${pages.find((x: any) => x.id === a.pageId)!.number}: ${JSON.stringify(a.text.slice(0, 30))} x ${JSON.stringify(b.text.slice(0, 30))}`);
}
if (flag === "--apply") {
  for (const o of out) {
    const r = await fetch(`http://localhost:3000/api/stories/${storyId}/texts`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ textId: o.id, box: o.to }) });
    if (!r.ok) console.log("FAILED", o.id, r.status, await r.text());
  }
  for (const [id, a] of aligns) await db.update(storyTexts).set({ look: { ...(texts as any[]).find((x) => x.id === id).look, align: a } } as any).where(eq(storyTexts.id, id));
  console.log("applied", aligns.size, "alignments");
}
process.exit(0);
