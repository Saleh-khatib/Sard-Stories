import { readFile, mkdtemp } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/db/client";
import { storyPages } from "../src/db/schema";
import { M1SettingsSchema, TextSchema, type TextStyle } from "../src/settings/schema";
import { addCast, updateCast } from "../src/server/cast";
import { fontMetrics, listFonts, saveFont, textCheck } from "../src/server/fonts";
import { addPages, placeText, saveText } from "../src/stories/content";
import type { Measure } from "../src/stories/text-fit";
import { MM_PER_PT, fitStyled, pxPerMm, styleOf } from "../src/stories/text-style";
import { publishCheck } from "../src/stories/validate";
import { createDraftStory, updateStory, type Ctx } from "../src/stories/versions";

const settings = { ...M1SettingsSchema.parse({}), version: 1 };
/** Every letter is 0.5 of the size wide. */
const mono: Measure = (t, size) => t.length * size * 0.5;
// A free font that ships with pdfjs-dist: real glyph widths for the tests, nothing committed.
const LIBERATION = join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts", "LiberationSans-Regular.ttf");
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#888888" } }).png().toBuffer();
const narration = (more: Partial<TextStyle> = {}): TextStyle => ({ ...TextSchema.parse({}).styles.find((s) => s.name === "Narration")!, ...more });

describe("text styles in Settings", () => {
  it("comes with four styles, and refuses two of the same name or a font outside the font folder", () => {
    const d = TextSchema.parse({});
    expect(d.styles.map((s) => s.name)).toEqual(["Title", "Narration", "Dialogue", "Credit"]);
    expect(d.styles[1]).toMatchObject({ font: null, sizePt: 18, align: "center", lineHeight: 1.25, minShrinkPct: 80, glowPt: 0 });
    expect(TextSchema.safeParse({ styles: [{ name: "Body" }, { name: "body" }] }).success).toBe(false);
    expect(TextSchema.safeParse({ styles: [{ name: "Body", font: "../app.sqlite" }] }).success).toBe(false);
    expect(TextSchema.safeParse({ styles: [] }).success).toBe(false);
    expect(styleOf(d.styles, "Gone").name).toBe("Title");
  });
});

describe("fitting text in its style", () => {
  // 1 picture pixel per mm: an 18 pt style is 6.35 px.
  const style = narration();
  const target = 18 * MM_PER_PT;

  it("sets text at the style's size, shrinks it to fit, and overflows below the smallest size", () => {
    expect(pxPerMm({ width: 600, layout: "spread" }, { widthMm: 300, heightMm: 270 })).toBe(1);
    expect(pxPerMm({ width: 600, layout: "single" }, { widthMm: 300, heightMm: 270 })).toBe(2);
    const roomy = fitStyled("Dana ran home", { w: 200, h: 50 }, style, mono, 1);
    expect(roomy).toMatchObject({ overflow: false, target });
    expect(roomy.size).toBeCloseTo(target);
    // 13 letters at 0.5 of the size need 41.3 px; a 37 px box takes 90% of the size, one line.
    const tight = fitStyled("Dana ran home", { w: 37, h: 8 }, style, mono, 1);
    expect(tight.overflow).toBe(false);
    expect(tight.size / target).toBeGreaterThan(0.85);
    expect(tight.size / target).toBeLessThan(0.9);
    // 30 px is 73%: below the 80% floor.
    expect(fitStyled("Dana ran home", { w: 30, h: 8 }, style, mono, 1)).toMatchObject({ overflow: true, size: target * 0.8 });
    expect(fitStyled("Dana ran home", { w: 30, h: 8 }, narration({ minShrinkPct: 70 }), mono, 1).overflow).toBe(false);
    // No page size yet: the text fills its box.
    expect(fitStyled("Hi", { w: 200, h: 50 }, style, mono, null)).toMatchObject({ target: null, overflow: false, size: 40 });
  });
});

describe("font files", () => {
  it("keeps a TTF under the storage root by its contents, lists it, and measures with its glyphs", async () => {
    const root = await mkdtemp(join(tmpdir(), "fonts-"));
    const data = await readFile(LIBERATION);
    await expect(saveFont("not-a-font.ttf", await png(4, 4), root)).rejects.toThrow("not a font");
    await expect(saveFont("Liberation.woff", data, root)).rejects.toThrow("TTF or OTF");
    const a = await saveFont("Liberation.ttf", data, root);
    const b = await saveFont("copy.ttf", data, root);
    expect(a.file).toMatch(/^[0-9a-f]{16}\.ttf$/);
    expect(b.file).toBe(a.file);
    expect(await listFonts(root)).toEqual([{ file: a.file, family: "Liberation Sans", style: "Regular", fileName: "Liberation.ttf", postscript: "LiberationSans" }]);
    const m = (await fontMetrics(a.file, root))!;
    // Real widths from the glyphs: a W is wider than three i.
    expect(m.measure("W", 100)).toBeGreaterThan(m.measure("i", 100) * 3);
    expect(m.measure("Christopherson ran home", 100)).toBeCloseTo(1128.37, 1);
    expect(m.missing("Dana 猫")).toEqual(["猫"]);
    expect(await fontMetrics("0123456789abcdef.ttf", root)).toBeNull();
    expect(await fontMetrics("../secret.ttf", root)).toBeNull();
  });
});

describe("the publish check fits every text", () => {
  async function story(box: { x: number; y: number; w: number; h: number }, words: string, styles?: (font: string) => TextStyle[]) {
    const db = await openMemoryDb();
    const root = await mkdtemp(join(tmpdir(), "fit-"));
    const ctx: Ctx = { db, settings, root };
    const s = await createDraftStory(ctx, "Star Door");
    await updateStory(ctx, s.id, { settings: { pageWidthMm: 300, pageHeightMm: 270 } });
    await addPages(ctx, s.id, [{ name: "s.png", data: await png(600, 270) }]);
    const [p] = await db.select().from(storyPages).where(eq(storyPages.storyId, s.id));
    const dana = await addCast(db, s.id, { name: "Dana", role: "main" });
    await updateCast(db, dana.id, { gender: "girl" });
    const t = await saveText(ctx, s.id, { pageId: p!.id, style: "Narration", text: words });
    await placeText(ctx, s.id, t.id, box);
    const font = (await saveFont("Liberation.ttf", await readFile(LIBERATION), root)).file;
    const check = async () => (await publishCheck(db, s.id, settings.stories, textCheck(styles ? styles(font) : [narration({ font })], root))).warnings;
    return { db, dana, check };
  }

  it("flags a text that does not fit with the drawn names", async () => {
    const { check } = await story({ x: 100, y: 100, w: 20, h: 8 }, "{dana} ran all the way home.");
    expect((await check()).some((w) => w.startsWith("Page 1: the text “{dana} ran all the way home.” does not fit its box in Narration, even at 80% of its size."))).toBe(true);
  });

  it("tests the longest name, says how many letters fit, and a name limit that fits clears it", async () => {
    // 18 pt Liberation Sans: "Dana ran home." is about 37 px wide at 1 px per mm; a 14-letter name needs about 64 px.
    const { db, dana, check } = await story({ x: 100, y: 100, w: 50, h: 9 }, "{dana} ran home.");
    const w = (await check()).find((x) => x.includes("14-letter name"));
    expect(w).toMatch(/^Page 1: with a 14-letter name \(Christopherson\) the text “\{dana\} ran home\.” does not fit its box, even at 80% of Narration's size\. Names up to \d+ letters fit: make the box bigger or the text shorter, or give Dana a name limit of \d+\.$/);
    const n = Number(w!.match(/Names up to (\d+) letters/)![1]);
    expect(n).toBeGreaterThan(4);
    expect(n).toBeLessThan(14);
    expect((await check()).some((x) => x.includes("does not fit its box in Narration"))).toBe(false);
    // A name limit the box holds clears the warning; one letter more brings it back.
    await updateCast(db, dana.id, { nameMaxLength: n });
    expect((await check()).some((x) => x.includes("14-letter"))).toBe(false);
    await updateCast(db, dana.id, { nameMaxLength: n + 1 });
    expect((await check()).some((x) => x.includes("14-letter"))).toBe(true);
  });

  it("names styles with no font file, and text in a style that is gone", async () => {
    const { check } = await story({ x: 100, y: 100, w: 200, h: 60 }, "{dana} ran home.", () => [narration({ name: "Body" })]);
    const w = await check();
    expect(w).toContain("The text style “Narration” is no longer in Settings, so its text is set as “Body”. Pick a style for it again.");
    expect(w).toContain("The text style “Body” has no font file yet, so its text is not checked against its box. Choose a font in Settings, Text styles.");
  });
});
