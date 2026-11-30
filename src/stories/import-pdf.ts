import { asc, eq } from "drizzle-orm";
import sharp from "sharp";
import { stories, storyPages, storyTexts } from "../db/schema";
import { artPlan, importTexts, type ImportedText } from "../pipeline/pdf-import";
import { openPdf, type PdfSheet } from "../pipeline/pdf-read";
import type { TextLook, TextStyle } from "../settings/schema";
import { ValidationError } from "../server/scenes";
import { storyPageSize, widthMmOf, type Layout } from "./book";
import { addPages, saveText, setCover, setLayout, setPageSize } from "./content";
import { StorySettingsSchema } from "./schema";
import type { Ctx } from "./versions";

/**
 * Imports a designer's PDF (Canva "PDF Print" with Flatten PDF off) into a draft story: each page's art without
 * its text, as the story's pictures, and each text box with its words and its look (font, size, colour,
 * alignment, line height, glow), placed where the designer put it. The first PDF page is the cover when it is a
 * spread. With `art: "keep"` the story's own pictures stay (for full-resolution art) and only the text comes in,
 * page for page.
 */

export type PdfImportOptions = { art: "pdf" | "keep"; replaceTexts: boolean };
export type PdfImportReport = {
  sheets: number;
  pictures: "added" | "kept";
  texts: number;
  /** Texts whose look was read from a Canva effect picture (a glow), and of those, whose letters were only in it. */
  effects: number;
  baked: number;
  dropped: { page: number; text: string; why: "under-art" | "invisible" | "off-sheet" | "duplicate" }[];
  fonts: { name: string; texts: number; uploaded: boolean }[];
  /** The art's resolution at print size, when it is below the print resolution. */
  lowDpi: { dpi: number; pages: number[] } | null;
  /** Pages whose main picture the designer stretched out of its proportions by more than the page shape tolerance. */
  stretched: number[];
  cover: { front: "left" | "right" } | null;
  pageSize: { widthMm: number; heightMm: number; set: boolean };
  notes: string[];
};
export type ImportFont = { file: string; postscript: string | null };
export type ImportProgress = (done: number, total: number, label?: string) => void;

const MM_PER_PT = 25.4 / 72;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** The style whose size is nearest the text's: it gives the text its smallest shrink. */
const nearestStyle = (styles: TextStyle[], sizePt: number) => styles.reduce((a, b) => (Math.abs(b.sizePt - sizePt) < Math.abs(a.sizePt - sizePt) ? b : a));

export async function importPdf(ctx: Ctx, storyId: string, data: Uint8Array, opts: PdfImportOptions, fonts: ImportFont[], progress: ImportProgress = () => {}): Promise<PdfImportReport> {
  const [story] = await ctx.db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) throw new ValidationError("Story not found", 404);
  const pictures = await ctx.db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(asc(storyPages.number));
  const existing = await ctx.db.select({ id: storyTexts.id }).from(storyTexts).where(eq(storyTexts.storyId, storyId));

  progress(0, 0, "Opening the PDF");
  const doc = await openPdf(data);
  try {
    const n = doc.sheets;
    if (!n) throw new ValidationError("The PDF has no pages.", 400);
    if (opts.art === "pdf" && pictures.length) throw new ValidationError(`This story has ${pictures.length} pictures already. Keep them and import only the PDF's text, or delete them first.`, 409);
    if (opts.art === "keep" && pictures.length !== n) throw new ValidationError(`The PDF has ${n} pages and the story ${pictures.length} pictures. To keep the story's pictures they must match page for page.`, 409);
    if (existing.length && !opts.replaceTexts) throw new ValidationError(`This story has ${existing.length} texts already. Choose to replace them to import the PDF's text.`, 409);

    const st = ctx.settings.stories;
    const tune = { matchPt: st.importMatchPt, boxGapLines: st.importBoxGapLines, vectorDpi: st.importVectorDpi };
    const report: PdfImportReport = { sheets: n, pictures: opts.art === "pdf" ? "added" : "kept", texts: 0, effects: 0, baked: 0, dropped: [], fonts: [], lowDpi: null, stretched: [], cover: null, pageSize: { widthMm: 0, heightMm: 0, set: false }, notes: [] };

    // The book's page size: the story's, or the PDF's (a sheet much wider than tall is two pages side by side).
    const first = await doc.sheet(0);
    const sheetMm = (s: PdfSheet) => ({ w: s.widthPt * MM_PER_PT, h: s.heightPt * MM_PER_PT });
    const sample = n > 1 ? await doc.sheet(1) : first;
    const { w: sw, h: sh } = sheetMm(sample);
    const spreads = sw / sh >= 1.5;
    let size = storyPageSize(StorySettingsSchema.parse(story.settings ?? {}));
    if (!size) {
      // Book sizes are whole millimetres; a PDF in points lands a fraction off (765 pt is 269.875 mm).
      size = { widthMm: Math.round(spreads ? sw / 2 : sw), heightMm: Math.round(sh) };
      await setPageSize(ctx, storyId, size);
      report.pageSize = { ...size, set: true };
    } else report.pageSize = { widthMm: size.widthMm, heightMm: size.heightMm, set: false };

    if (opts.replaceTexts && existing.length) await ctx.db.delete(storyTexts).where(eq(storyTexts.storyId, storyId));

    const lowDpi: number[] = [];
    let minDpi = Infinity;
    const fontUse = new Map<string, number>();
    const byName = new Map(fonts.filter((f) => f.postscript).map((f) => [f.postscript!, f.file]));
    const sheets: { texts: ImportedText[]; sheet: PdfSheet }[] = [];

    for (let i = 0; i < n; i++) {
      progress(i, n, `Page ${i + 1} of ${n}`);
      const sheet = i === 0 ? first : i === 1 ? sample : await doc.sheet(i);
      const px = (name: string) => doc.pixels(i, name);
      const r = await importTexts(sheet, tune, px);
      for (const d of r.dropped) report.dropped.push({ page: i + 1, ...d });
      if (opts.art === "pdf") {
        const plan = artPlan(sheet, r.art, tune);
        if (!plan.vector) {
          if (plan.dpi < st.printDpi) { lowDpi.push(i + 1); minDpi = Math.min(minDpi, plan.dpi); }
          if (plan.stretchPct / 100 > st.shapeTolerance) report.stretched.push(i + 1);
        }
        const raw = await doc.render(i, plan, r.effects);
        const png = await sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } }).removeAlpha().png({ compressionLevel: 9 }).toBuffer();
        await addPages(ctx, storyId, [{ name: `p${String(i + 1).padStart(2, "0")}.png`, data: png }]);
      }
      sheets.push({ texts: r.texts, sheet });
    }

    progress(n, n, "Placing the text");
    const placed = await ctx.db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(asc(storyPages.number));
    // The first page is the cover when it holds the back and front side by side; its front is the half with the
    // biggest words (the title).
    if (opts.art === "pdf" && placed[0] && sheetMm(first).w / sheetMm(first).h >= 1.5) {
      await setLayout(ctx, storyId, placed[0].id, "cover");
      const title = sheets[0]!.texts.reduce<ImportedText | null>((a, b) => (!a || b.sizePt > a.sizePt ? b : a), null);
      if (title) {
        const front = title.box.x + title.box.w / 2 < first.widthPt / 2 ? "left" : "right";
        await setCover(ctx, storyId, { coverFront: front });
        report.cover = { front };
      }
    }
    const pics = await ctx.db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(asc(storyPages.number));

    for (const [i, { texts, sheet }] of sheets.entries()) {
      const pic = pics[i];
      if (!pic) continue;
      const kx = pic.width / sheet.widthPt, ky = pic.height / sheet.heightPt;
      // Sizes follow the book: a PDF made at another size is scaled to the book's.
      const k = widthMmOf(size, pic.layout as Layout) / (sheet.widthPt * MM_PER_PT);
      for (const t of texts) {
        const style = nearestStyle(ctx.settings.text.styles, t.sizePt * k);
        const look: TextLook = {
          font: byName.get(t.font) ?? null, fontName: t.font,
          sizePt: Math.min(300, Math.max(4, round1(t.sizePt * k))), color: t.color,
          glowPt: Math.min(24, round1(t.glowPt * k)), glowColor: t.glowColor, align: t.align,
          lineHeight: Math.min(3, Math.max(0.8, t.lineHeight)),
        };
        // A little room either side, so the words wrap as the designer's box did.
        const pad = 0.15 * t.sizePt;
        // The words' outline is shorter than their lines at their line height, and a box shorter than that would
        // shrink the text below the designer's size: the box gets the full height, round the same middle.
        // Blank lines between paragraphs take a line each when the text is set.
        const blank = t.text.split("\n").filter((l) => !l.trim()).length;
        const h = Math.max(t.box.h, (t.lines + blank) * t.sizePt * look.lineHeight);
        // Whole pixels, rounded up, so the box never ends up a fraction short.
        const hPx = Math.ceil(h * ky) + 1;
        const box = { x: (t.box.x - pad) * kx, y: (t.box.y + t.box.h / 2) * ky - hPx / 2, w: (t.box.w + 2 * pad) * kx, h: hPx };
        await saveText(ctx, storyId, { pageId: pic.id, style: style.name, text: t.text, look, box });
        fontUse.set(t.font, (fontUse.get(t.font) ?? 0) + 1);
        report.texts++;
        if (t.effect) report.effects++;
        if (t.baked) report.baked++;
        if (t.skewed) report.notes.push(`Page ${i + 1}: “${t.text.slice(0, 30)}” is turned in the PDF; it is placed straight.`);
        if (t.otherFonts.length) report.notes.push(`Page ${i + 1}: “${t.text.slice(0, 30)}” mixes fonts (${[t.font, ...t.otherFonts].join(", ")}); it is set in ${t.font}.`);
      }
    }
    report.fonts = [...fontUse.entries()].sort((a, b) => b[1] - a[1]).map(([name, texts]) => ({ name, texts, uploaded: byName.has(name) }));
    if (lowDpi.length) report.lowDpi = { dpi: minDpi, pages: lowDpi };
    return report;
  } finally {
    await doc.close();
  }
}
