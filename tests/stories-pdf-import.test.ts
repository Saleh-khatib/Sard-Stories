import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import sharp from "sharp";
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/db/client";
import { stories, storyPages, storyTexts } from "../src/db/schema";
import { artPlan, importTexts } from "../src/pipeline/pdf-import";
import { openPdf } from "../src/pipeline/pdf-read";
import { M1SettingsSchema, TextSchema } from "../src/settings/schema";
import { addPages, linkTextFonts, saveText } from "../src/stories/content";
import { importPdf } from "../src/stories/import-pdf";
import { lookOf } from "../src/stories/text-style";
import { publishCheck } from "../src/stories/validate";
import { createDraftStory, type Ctx } from "../src/stories/versions";

/**
 * A two-page PDF built by hand the way Canva writes one: tagged art (Figure) and paragraphs (P, H1 with MCIDs),
 * effect copies and effect pictures as Artifacts. 600 × 270 mm sheets, two book pages each.
 */
const W = 1700.79, H = 765.35;
const tune = { matchPt: 1.5, boxGapLines: 3, vectorDpi: 300 };

function rgbImage(w: number, h: number, rgb: [number, number, number]) {
  const data = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) data.set(rgb, i * 3);
  return data;
}
/** An effect picture: a translucent halo, with an opaque core (the letters) when `core` is given. */
function effect(w: number, h: number, halo: [number, number, number], core?: { rgb: [number, number, number]; x0: number; x1: number; y0: number; y1: number }) {
  const rgb = Buffer.alloc(w * h * 3), alpha = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (x < 1 || x >= w - 1 || y < 1 || y >= h - 1) continue;
    const inCore = core && x >= core.x0 && x < core.x1 && y >= core.y0 && y < core.y1;
    rgb.set(inCore ? core.rgb : halo, i * 3);
    alpha[i] = inCore ? 255 : 100;
  }
  return { rgb, alpha };
}

function buildPdf(): Buffer {
  const objs: (string | Buffer)[] = [];
  const add = (o: string | Buffer) => { objs.push(o); return objs.length; };
  const stream = (dict: string, data: Buffer) => Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`), data, Buffer.from("\nendstream")]);
  const image = (w: number, h: number, data: Buffer, cs: string, extra = "") => add(stream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /FlateDecode ${extra}`, deflateSync(data)));

  const catalog = add("<< /Type /Catalog /Pages 2 0 R /MarkInfo << /Marked true >> >>");
  const pagesId = add("PAGES");
  const bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const regular = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const hidden = add("<< /Type /ExtGState /ca 0 >>");
  const shown = add("<< /Type /ExtGState /ca 1 >>");
  const res = (xo: Record<string, number>) => `/Resources << /XObject << ${Object.entries(xo).map(([k, v]) => `/${k} ${v} 0 R`).join(" ")} >> /Font << /F1 ${bold} 0 R /F2 ${regular} 0 R >> /ExtGState << /G0 ${hidden} 0 R /G1 ${shown} 0 R >> >>`;

  // Page 1, the cover: green art; the title is invisible words with its letters in a glow picture (yellow on orange).
  const art1 = image(600, 270, rgbImage(600, 270, [40, 160, 60]), "/DeviceRGB");
  const fx1 = effect(63, 12, [255, 200, 0], { rgb: [255, 238, 136], x0: 5, x1: 55, y0: 4, y1: 9 });
  const fx1Mask = image(63, 12, fx1.alpha, "/DeviceGray");
  const fx1Img = image(63, 12, fx1.rgb, "/DeviceRGB", `/SMask ${fx1Mask} 0 R`);
  const c1 = [
    `/Figure <</MCID 0>> BDC q ${W} 0 0 ${H} 0 0 cm /Im1 Do Q EMC`,
    "/H1 <</MCID 1>> BDC q /G0 gs BT /F1 60 Tf 0 0 0 rg 100 400 Td (Dana and the Star) Tj ET Q EMC",
    "/Artifact BMC q 630 0 0 120 70 370 cm /Fx1 Do Q EMC",
  ].join("\n");
  const content1 = add(stream("", Buffer.from(c1)));
  const page1 = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] ${res({ Im1: art1, Fx1: fx1Img })} /Contents ${content1} 0 R >>`);

  // Page 2: old words under blue art, a red shape, narration in two paragraphs, and "Look!" with a dark glow.
  const art2 = image(600, 270, rgbImage(600, 270, [30, 60, 200]), "/DeviceRGB");
  const fx2 = effect(18, 7, [0, 0, 0]);
  const fx2Mask = image(18, 7, fx2.alpha, "/DeviceGray");
  const fx2Img = image(18, 7, fx2.rgb, "/DeviceRGB", `/SMask ${fx2Mask} 0 R`);
  const c2 = [
    "/P <</MCID 0>> BDC BT /F2 30 Tf 1 1 1 rg 100 500 Td (Old words) Tj ET EMC",
    `/Figure <</MCID 1>> BDC q ${W} 0 0 ${H} 0 0 cm /Im2 Do Q EMC`,
    "q 1 0 0 rg 1600 650 80 60 re f Q",
    "/P <</MCID 2>> BDC BT /F2 20 Tf 1 1 1 rg 100 300 Td (She sat by the window) Tj 0 -28 Td (watching the stars.) Tj ET EMC",
    // "The end." with Canva's outline effect: the same letters stroked as paths right after the words.
    "/P <</MCID 3>> BDC BT /F2 20 Tf 1 1 1 rg 100 216 Td (The end.) Tj ET q 90 206 200 40 re W n 0 0 0 RG 6 w q 100 220 m 140 220 l S Q q 150 220 m 190 220 l S Q Q EMC",
    // A stroked shape that is part of the art (not after words): it stays.
    "q 0 0 0 RG 6 w q 1500 100 m 1650 100 l S Q q 1500 140 m 1650 140 l S Q Q",
    "/Artifact BMC q /G0 gs BT /F1 40 Tf 0 0 0 rg 1000 300 Td (Look!) Tj ET Q EMC",
    "/Artifact BMC q 180 0 0 70 980 285 cm /Fx2 Do Q EMC",
    "/P <</MCID 4>> BDC BT /F1 40 Tf 1 1 1 rg 1000 300 Td (Look!) Tj ET EMC",
  ].join("\n");
  const content2 = add(stream("", Buffer.from(c2)));
  const page2 = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] ${res({ Im2: art2, Fx2: fx2Img })} /Contents ${content2} 0 R >>`);
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${page1} 0 R ${page2} 0 R] /Count 2 >>`;

  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n")];
  const offsets: number[] = [];
  let at = parts[0]!.length;
  objs.forEach((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), typeof o === "string" ? Buffer.from(o) : o, Buffer.from("\nendobj\n")]);
    offsets.push(at);
    parts.push(b);
    at += b.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${at}\n%%EOF\n`));
  return Buffer.concat(parts);
}

const PDF = buildPdf();
const settings = { ...M1SettingsSchema.parse({}), version: 1 };
const near = (hex: string, rgb: [number, number, number], tol = 24) => [1, 3, 5].every((k, i) => Math.abs(parseInt(hex.slice(k, k + 2), 16) - rgb[i]!) <= tol);

describe("reading a designer's PDF", () => {
  it("keeps the tagged words with their look, joins wrapped lines, and leaves out words under the art", async () => {
    const doc = await openPdf(new Uint8Array(PDF));
    expect(doc.sheets).toBe(2);
    const s2 = await doc.sheet(1);
    expect(s2.widthPt).toBeCloseTo(W);
    const r = await importTexts(s2, tune, (n) => doc.pixels(1, n));
    expect(r.dropped).toEqual([{ text: "Old words", why: "under-art" }]);
    expect(r.texts.map((t) => t.text)).toEqual(["She sat by the window watching the stars.\n\nThe end.", "Look!"]);
    const [narration, look] = r.texts;
    expect(narration).toMatchObject({ font: "Helvetica", sizePt: 20, color: "#ffffff", align: "left", glowPt: 0, baked: false });
    expect(narration!.lineHeight).toBeCloseTo(28 / 20, 2);
    // Two wrapped lines and "The end.": the words were set on three lines.
    expect(narration!.lines).toBe(3);
    // Its box starts at the words and runs from the first line's top to the last line's bottom.
    expect(narration!.box.x).toBeCloseTo(100, 0);
    expect(narration!.box.y).toBeLessThan(H - 300);
    expect(narration!.box.y + narration!.box.h).toBeGreaterThan(H - 216);
    // The glow was drawn as a picture behind a copy of the words: its colour and reach come from that picture.
    expect(look).toMatchObject({ font: "Helvetica-Bold", sizePt: 40, color: "#ffffff", effect: true, baked: false });
    expect(near(look!.glowColor, [0, 0, 0])).toBe(true);
    expect(look!.glowPt).toBeGreaterThan(0);
    await doc.close();
  });

  it("reads a title whose letters are only in its glow picture", async () => {
    const doc = await openPdf(new Uint8Array(PDF));
    const r = await importTexts(await doc.sheet(0), tune, (n) => doc.pixels(0, n));
    expect(r.texts).toHaveLength(1);
    const title = r.texts[0]!;
    expect(title).toMatchObject({ text: "Dana and the Star", font: "Helvetica-Bold", sizePt: 60, baked: true, effect: true });
    expect(near(title.color, [255, 238, 136])).toBe(true);
    expect(near(title.glowColor, [255, 200, 0])).toBe(true);
    expect(title.glowPt).toBeGreaterThan(0);
    await doc.close();
  });

  it("draws the art with its shapes and without its words or their effects", async () => {
    const doc = await openPdf(new Uint8Array(PDF));
    for (const [i, base] of [[0, [40, 160, 60]], [1, [30, 60, 200]]] as const) {
      const sheet = await doc.sheet(i);
      const r = await importTexts(sheet, tune, (n) => doc.pixels(i, n));
      const plan = artPlan(sheet, r.art, tune);
      // At the art picture's own resolution: 600 px across the sheet.
      expect(plan).toMatchObject({ width: 600, height: 270, vector: false, stretchPct: 0 });
      expect(plan.dpi).toBe(Math.round((600 / W) * 72));
      const px = await doc.render(i, plan, r.effects);
      const at = (xPt: number, yPt: number) => { const k = (Math.round(yPt * plan.scale) * px.width + Math.round(xPt * plan.scale)) * 4; return [px.data[k]!, px.data[k + 1]!, px.data[k + 2]!]; };
      // Where the words (and the title's glow picture) were, the art shows through.
      const words = i === 0 ? at(300, H - 415) : at(150, H - 290);
      words.forEach((c, k) => expect(Math.abs(c - base[k]!)).toBeLessThan(12));
      if (i === 1) {
        expect(at(1640, H - 680)).toEqual([255, 0, 0]);
        // The outline of "The end." is gone with its words; the art's own strokes stay.
        at(120, H - 220).forEach((c, k) => expect(Math.abs(c - base[k]!)).toBeLessThan(12));
        expect(Math.max(...at(1575, H - 100))).toBeLessThan(120); // dark line on the blue art (max channel 200)
      }
    }
    await doc.close();
  });
});

describe("importing a designer's PDF into a story", () => {
  async function story(name = "Star Door") {
    const db = await openMemoryDb();
    const ctx: Ctx = { db, settings, root: await mkdtemp(join(tmpdir(), "pdf-import-")) };
    const s = await createDraftStory(ctx, name);
    const pages = () => db.select().from(storyPages).where(eq(storyPages.storyId, s.id)).orderBy(asc(storyPages.number));
    const texts = () => db.select().from(storyTexts).where(eq(storyTexts.storyId, s.id));
    return { db, ctx, id: s.id, pages, texts };
  }

  it("makes each page a picture, the first the cover, and places every text with its look", async () => {
    const { db, ctx, id, pages, texts } = await story();
    const steps: string[] = [];
    const report = await importPdf(ctx, id, new Uint8Array(PDF), { art: "pdf", replaceTexts: false }, [], (_d, _t, l) => { if (l) steps.push(l); });
    expect(steps).toContain("Page 2 of 2");
    expect(report).toMatchObject({ sheets: 2, pictures: "added", texts: 3, effects: 2, baked: 1, cover: { front: "left" }, pageSize: { widthMm: 300, heightMm: 270, set: true } });
    expect(report.dropped).toEqual([{ page: 2, text: "Old words", why: "under-art" }]);
    expect(report.fonts).toEqual([{ name: "Helvetica", texts: 1, uploaded: false }, { name: "Helvetica-Bold", texts: 2, uploaded: false }].sort((a, b) => b.texts - a.texts));
    expect(report.lowDpi).toEqual({ dpi: 25, pages: [1, 2] });

    const ps = await pages();
    expect(ps.map((p) => [p.layout, p.width, p.height])).toEqual([["cover", 600, 270], ["spread", 600, 270]]);
    // Stored lossless, and without the words.
    expect((await sharp(ps[1]!.imagePath).metadata()).format).toBe("png");
    const [row] = await db.select().from(stories).where(eq(stories.id, id));
    expect(row!.settings).toMatchObject({ pageWidthMm: 300, pageHeightMm: 270, coverFront: "left" });

    const all = await texts();
    const title = all.find((t) => t.text === "Dana and the Star")!;
    expect(title.pageId).toBe(ps[0]!.id);
    expect(title.look).toMatchObject({ font: null, fontName: "Helvetica-Bold", sizePt: 60, align: "center" });
    // Placed in the picture's pixels: 600 px for 1700.79 pt, with a little room either side.
    const k = 600 / W;
    expect(title.box!.x).toBeCloseTo((100 - 9) * k, 0);
    expect(title.style).toBe("Title");
    const narration = all.find((t) => t.text.startsWith("She sat"))!;
    expect(narration.style).toBe("Narration");
    expect(narration.look).toMatchObject({ fontName: "Helvetica", sizePt: 20, color: "#ffffff", align: "left" });

    // The publish check names the fonts to upload; uploading one links its texts.
    const w = (await publishCheck(db, id, settings.stories, { styles: settings.text.styles, fonts: async () => null })).warnings;
    expect(w).toContain("The font Helvetica-Bold from the designer's PDF is not uploaded yet, so its 2 texts are set in the app's sans and not checked against their boxes. Upload the font file in Settings, Text styles.");
    expect(await linkTextFonts(db, [{ file: "0123456789abcdef.ttf", postscript: "Helvetica-Bold" }])).toBe(2);
    expect((await texts()).find((t) => t.text === "Look!")!.look!.font).toBe("0123456789abcdef.ttf");
  });

  it("keeps the story's pictures and puts the text on them page for page", async () => {
    const { ctx, id, pages, texts } = await story();
    const png = (w: number) => sharp({ create: { width: w, height: 1080, channels: 3, background: "#808080" } }).png().toBuffer();
    await addPages(ctx, id, [{ name: "a.png", data: await png(2400) }, { name: "b.png", data: await png(2400) }]);
    const report = await importPdf(ctx, id, new Uint8Array(PDF), { art: "keep", replaceTexts: false }, [{ file: "0123456789abcdef.ttf", postscript: "Helvetica" }]);
    expect(report).toMatchObject({ pictures: "kept", texts: 3, lowDpi: null, cover: null });
    expect(report.fonts.find((f) => f.name === "Helvetica")).toMatchObject({ uploaded: true });
    expect((await pages()).length).toBe(2);
    const narration = (await texts()).find((t) => t.text.startsWith("She sat"))!;
    // 2400 px pictures: four times the PDF's 600 px art.
    expect(narration.box!.x).toBeCloseTo((100 - 3) * (2400 / W), 0);
    // Tall enough for its four lines (three of words, one blank) at the designer's size and line height, so the
    // text is not shrunk below it, and centred on the words where the designer put them.
    const ky = 1080 / H;
    expect(narration.box!.h).toBeGreaterThanOrEqual(4 * 20 * 1.4 * ky - 0.01);
    const s2 = await (await openPdf(new Uint8Array(PDF))).sheet(1);
    const src = (await importTexts(s2, tune, async () => null)).texts.find((t) => t.text.startsWith("She sat"))!;
    expect(Math.abs(narration.box!.y + narration.box!.h / 2 - (src.box.y + src.box.h / 2) * ky)).toBeLessThanOrEqual(1);
    expect(narration.look!.font).toBe("0123456789abcdef.ttf");
  });

  it("refuses to add pictures to a story that has some, a page count that does not match, or texts it would replace unasked", async () => {
    const { ctx, id } = await story();
    const png = await sharp({ create: { width: 600, height: 270, channels: 3, background: "#808080" } }).png().toBuffer();
    await addPages(ctx, id, [{ name: "a.png", data: png }]);
    await expect(importPdf(ctx, id, new Uint8Array(PDF), { art: "pdf", replaceTexts: false }, [])).rejects.toThrow("This story has 1 pictures already");
    await expect(importPdf(ctx, id, new Uint8Array(PDF), { art: "keep", replaceTexts: false }, [])).rejects.toThrow("The PDF has 2 pages and the story 1 pictures");
    await addPages(ctx, id, [{ name: "b.png", data: png }]);
    const [p] = await ctx.db.select().from(storyPages).where(eq(storyPages.storyId, id));
    await saveText(ctx, id, { pageId: p!.id, style: "Narration", text: "Hello" });
    await expect(importPdf(ctx, id, new Uint8Array(PDF), { art: "keep", replaceTexts: false }, [])).rejects.toThrow("This story has 1 texts already");
    expect((await importPdf(ctx, id, new Uint8Array(PDF), { art: "keep", replaceTexts: true }, [])).texts).toBe(3);
    await expect(importPdf(ctx, id, new Uint8Array(Buffer.from("not a pdf")), { art: "keep", replaceTexts: true }, [])).rejects.toThrow("not a PDF that can be read");
  });
});

describe("a text's own look", () => {
  it("sets the text over its style; a font not uploaded yet sets it in the app's sans", () => {
    const styles = TextSchema.parse({}).styles.map((s) => (s.name === "Narration" ? { ...s, font: "aaaaaaaaaaaaaaaa.ttf" } : s));
    const look = { font: null, fontName: "FuturaLTPro-Book", sizePt: 33.7, color: "#faf5f5", glowPt: 1.7, glowColor: "#000000", align: "left" as const, lineHeight: 1.38 };
    expect(lookOf(styles, { style: "Narration" }).font).toBe("aaaaaaaaaaaaaaaa.ttf");
    expect(lookOf(styles, { style: "Narration", look })).toMatchObject({ name: "Narration", font: null, sizePt: 33.7, color: "#faf5f5", glowPt: 1.7, align: "left", lineHeight: 1.38, minShrinkPct: 80 });
    expect(lookOf(styles, { style: "Narration", look: { ...look, font: "bbbbbbbbbbbbbbbb.ttf" } }).font).toBe("bbbbbbbbbbbbbbbb.ttf");
  });
});
