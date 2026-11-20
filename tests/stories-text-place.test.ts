import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { openMemoryDb } from "../src/db/client";
import { storyPages, storyTexts } from "../src/db/schema";
import { M1SettingsSchema } from "../src/settings/schema";
import { addCast } from "../src/server/cast";
import { clampBox, cutBox, scaleBox, textPlacement } from "../src/stories/book";
import { compareVersions } from "../src/stories/compare-server";
import { addPages, cropPage, placeText, replacePage, saveText, setNoCharacters, splitPage } from "../src/stories/content";
import { previewPages } from "../src/stories/library";
import { fitText, wrapLines, type Measure } from "../src/stories/text-fit";
import { publishCheck } from "../src/stories/validate";
import { createDraftStory, getVersion, publish, updateStory, type Ctx } from "../src/stories/versions";

const settings = { ...M1SettingsSchema.parse({}), version: 1 };
const BOOK = { widthMm: 300, heightMm: 270 };
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#888888" } }).png().toBuffer();
/** Every letter is 0.5 of the size wide: easy sums. */
const mono: Measure = (t, size) => t.length * size * 0.5;

async function story() {
  const db = await openMemoryDb();
  const root = await mkdtemp(join(tmpdir(), "place-"));
  const ctx: Ctx = { db, settings, root };
  const s = await createDraftStory(ctx, "Star Door");
  const pages = async () => db.select().from(storyPages).where(eq(storyPages.storyId, s.id)).orderBy(storyPages.number);
  const texts = async () => db.select().from(storyTexts).where(eq(storyTexts.storyId, s.id));
  return { db, ctx, id: s.id, pages, texts };
}

describe("text box geometry", () => {
  // A 600 × 270 px spread of two 300 × 270 mm pages: 1 px per mm, so a 10 mm margin is 10 px.
  const spread = { width: 600, height: 270, layout: "spread" as const };
  it("knows the half a box is on, the fold and the safe margin", () => {
    expect(textPlacement({ x: 20, y: 20, w: 100, h: 50 }, spread, BOOK, 10)).toMatchObject({ half: "left", crossesFold: false, outsideSafe: false, safe: { mx: 10, my: 10 } });
    expect(textPlacement({ x: 350, y: 20, w: 100, h: 50 }, spread, BOOK, 10)).toMatchObject({ half: "right", crossesFold: false, outsideSafe: false });
    expect(textPlacement({ x: 240, y: 20, w: 100, h: 50 }, spread, BOOK, 10)).toMatchObject({ half: "left", crossesFold: true, outsideSafe: true });
    // 5 px from the fold, 5 px from the trim.
    expect(textPlacement({ x: 200, y: 20, w: 95, h: 50 }, spread, BOOK, 10).outsideSafe).toBe(true);
    expect(textPlacement({ x: 5, y: 20, w: 50, h: 50 }, spread, BOOK, 10).outsideSafe).toBe(true);
    // A single page has no fold; no page size, no margin check.
    expect(textPlacement({ x: 140, y: 20, w: 50, h: 50 }, { width: 300, height: 270, layout: "single" }, BOOK, 10)).toMatchObject({ half: null, crossesFold: false, outsideSafe: false });
    expect(textPlacement({ x: 0, y: 0, w: 50, h: 50 }, spread, null, 10)).toMatchObject({ outsideSafe: null, safe: null });
  });

  it("keeps boxes in whole pixels inside the picture through a clamp, a new size and a cut", () => {
    expect(clampBox({ x: -5.4, y: 10.6, w: 700, h: 20.2 }, 600, 270)).toEqual({ x: 0, y: 11, w: 600, h: 20 });
    expect(scaleBox({ x: 100, y: 50, w: 200, h: 100 }, { width: 600, height: 270 }, { width: 1200, height: 540 })).toEqual({ x: 200, y: 100, w: 400, h: 200 });
    expect(cutBox({ x: 350, y: 20, w: 100, h: 50 }, { left: 300, top: 0, width: 300, height: 270 })).toEqual({ x: 50, y: 20, w: 100, h: 50 });
    expect(cutBox({ x: 280, y: 20, w: 100, h: 50 }, { left: 300, top: 0, width: 300, height: 270 })).toEqual({ x: 0, y: 20, w: 80, h: 50 });
  });
});

describe("fitting text to its box", () => {
  it("wraps at spaces, and inside a word only when the word alone is too wide", () => {
    expect(wrapLines("the cat sat on the mat", 6, 1, mono)).toEqual(["the cat sat", "on the mat"]); // 12 letters a line
    expect(wrapLines("Christopherson", 4, 1, mono)).toEqual(["Christop", "herson"]);
    expect(wrapLines("one\ntwo", 100, 1, mono)).toEqual(["one", "two"]);
  });

  it("finds the largest size that fits the width and the height, and a longer name gets smaller", () => {
    const a = fitText("Dana ran home", { w: 200, h: 100 }, mono);
    expect(a.lines.length * a.size * 1.25).toBeLessThanOrEqual(100.001);
    expect(a.lines.every((l) => mono(l, a.size) <= 200.001)).toBe(true);
    const b = fitText("Christopherson ran home", { w: 200, h: 100 }, mono);
    expect(b.size).toBeLessThan(a.size);
    expect(fitText("Hi", { w: 200, h: 100 }, mono, { max: 20 }).size).toBe(20);
    expect(fitText("  ", { w: 200, h: 100 }, mono).lines).toEqual([]);
  });
});

describe("text placed on the page", () => {
  it("stores a box without touching the words, keeps it in versions, preview and compare", async () => {
    const { db, ctx, id, pages } = await story();
    await addPages(ctx, id, [{ name: "s.png", data: await png(600, 270) }]);
    const [p] = await pages();
    const t = await saveText(ctx, id, { pageId: p!.id, style: "Narration", text: "{hero} ran home." });
    expect(await placeText(ctx, id, t.id, { x: 20.4, y: 20, w: 100, h: 50 })).toEqual({ x: 20, y: 20, w: 100, h: 50 });
    expect((await previewPages(db, id, null)).texts).toEqual([{ id: t.id, pageId: p!.id, style: "Narration", text: "{hero} ran home.", textAr: null, box: { x: 20, y: 20, w: 100, h: 50 }, look: null }]);
    // Saving the words keeps the box.
    await saveText(ctx, id, { id: t.id, pageId: p!.id, style: "Narration", text: "{hero} ran." });
    await setNoCharacters(ctx, id, p!.id, true);
    await addCast(db, id, { name: "Hero", role: "main" });
    await publish(ctx, id);
    expect((await getVersion(db, id, 1)).snapshot.texts[0]!.box).toEqual({ x: 20, y: 20, w: 100, h: 50 });
    expect((await previewPages(db, id, 1)).characters).toEqual([{ tag: "hero", name: "Hero", gender: null, allowedGenders: ["boy", "girl"] }]);
    await placeText(ctx, id, t.id, { x: 350, y: 20, w: 100, h: 50 });
    expect((await compareVersions(ctx, id, 1, "working")).pages[0]!.changes).toContain("Text “{hero} ran.” moved");
  });

  it("moves boxes with the picture: a new size scales them, a crop shifts them, a split takes them to their half", async () => {
    const { ctx, id, pages, texts } = await story();
    await addPages(ctx, id, [{ name: "s.png", data: await png(600, 270) }]);
    const [p] = await pages();
    const a = await saveText(ctx, id, { pageId: p!.id, style: "Narration", text: "left" });
    const b = await saveText(ctx, id, { pageId: p!.id, style: "Narration", text: "right" });
    const c = await saveText(ctx, id, { pageId: p!.id, style: "Narration", text: "not placed" });
    await placeText(ctx, id, a.id, { x: 20, y: 20, w: 100, h: 50 });
    await placeText(ctx, id, b.id, { x: 350, y: 20, w: 100, h: 50 });
    const box = async (tid: string) => (await texts()).find((t) => t.id === tid)!;

    await replacePage(ctx, id, p!.id, await png(1200, 540));
    expect((await box(a.id)).box).toEqual({ x: 40, y: 40, w: 200, h: 100 });

    await replacePage(ctx, id, p!.id, await png(1300, 540)); // 50 px too wide on each side for the 300 × 270 spread
    expect((await box(b.id)).box).toEqual({ x: 758, y: 40, w: 217, h: 100 });
    await cropPage(ctx, id, p!.id);
    expect((await box(b.id)).box).toEqual({ x: 708, y: 40, w: 217, h: 100 });

    await splitPage(ctx, id, p!.id);
    const [first, second] = await pages();
    expect([(await box(a.id)).pageId, (await box(b.id)).pageId, (await box(c.id)).pageId]).toEqual([first!.id, second!.id, first!.id]);
    expect((await box(b.id)).box).toEqual({ x: 108, y: 40, w: 217, h: 100 });

    // Right to left: the right half is page 1, and the right-half text stays on it.
    const r = await story();
    await updateStory(r.ctx, r.id, { settings: { readingDirection: "rtl" } });
    await addPages(r.ctx, r.id, [{ name: "s.png", data: await png(600, 270) }]);
    const [rp] = await r.pages();
    const rt = await saveText(r.ctx, r.id, { pageId: rp!.id, style: "Narration", text: "right" });
    await placeText(r.ctx, r.id, rt.id, { x: 350, y: 20, w: 100, h: 50 });
    await splitPage(r.ctx, r.id, rp!.id);
    const [r1] = await r.pages();
    expect((await r.texts())[0]).toMatchObject({ pageId: r1!.id, box: { x: 50, y: 20, w: 100, h: 50 } });
  });

  it("flags text across the fold, outside the safe margin, or not placed yet", async () => {
    const { db, ctx, id, pages } = await story();
    await addPages(ctx, id, [{ name: "s.png", data: await png(600, 270) }, { name: "p.png", data: await png(300, 270) }]);
    const [s, p] = await pages();
    const fold = await saveText(ctx, id, { pageId: s!.id, style: "Narration", text: "Across the fold" });
    const edge = await saveText(ctx, id, { pageId: s!.id, style: "Narration", text: "At the edge" });
    const fine = await saveText(ctx, id, { pageId: s!.id, style: "Narration", text: "Fine" });
    await saveText(ctx, id, { pageId: p!.id, style: "Narration", text: "Nowhere yet" });
    await saveText(ctx, id, { pageId: p!.id, style: "Narration", text: "  " }); // empty: nothing to place
    await placeText(ctx, id, fold.id, { x: 250, y: 20, w: 100, h: 50 });
    await placeText(ctx, id, edge.id, { x: 5, y: 20, w: 50, h: 50 });
    await placeText(ctx, id, fine.id, { x: 400, y: 100, w: 100, h: 50 });
    const w = (await publishCheck(db, id, settings.stories)).warnings;
    expect(w).toContain("Page 1: the text “Across the fold” runs across the fold, so the binding cuts it in two.");
    expect(w).toContain("Page 1: the text “At the edge” is closer than 10 mm to the trim or the fold.");
    expect(w).toContain("Text not placed on the page yet: page 2.");
    expect(w.filter((x) => x.includes("“Fine”"))).toEqual([]);
    expect((await publishCheck(db, id, { ...settings.stories, textSafeMm: 4 })).warnings.some((x) => x.includes("At the edge"))).toBe(false);
  });
});
