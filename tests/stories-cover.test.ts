import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/db/client";
import { stories, storyPages } from "../src/db/schema";
import { M1SettingsSchema } from "../src/settings/schema";
import { bookPages, brokenSpreads, coverFront, coverPages, middleOf, pxPerMm, regionOf, shapeOf, textPlacement, widthMmOf } from "../src/stories/book";
import { addPages, placeText, reorderPages, saveText, setCover, setLayout, setPageSize, splitPage } from "../src/stories/content";
import { previewPages } from "../src/stories/library";
import { publishCheck } from "../src/stories/validate";
import { createDraftStory, updateStory, type Ctx } from "../src/stories/versions";

const settings = { ...M1SettingsSchema.parse({}), version: 1 };
const BOOK = { widthMm: 300, heightMm: 270 };
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#888888" } }).png().toBuffer();

describe("cover geometry", () => {
  const withSpine = { ...BOOK, spineMm: 20 };
  it("is two pages and the spine wide, with the spine in the middle", () => {
    expect(widthMmOf(BOOK, "cover")).toBe(600);
    expect(widthMmOf(withSpine, "cover")).toBe(620);
    expect(shapeOf(withSpine, "cover")).toBeCloseTo(620 / 270);
    // 620 px wide: 1 px per mm, the spine from 300 to 320.
    const pic = { width: 620, height: 270, layout: "cover" as const };
    expect(pxPerMm(pic, withSpine)).toBe(1);
    expect(middleOf(pic, withSpine)).toEqual({ x0: 300, x1: 320 });
    expect(middleOf({ width: 600, layout: "spread" }, BOOK)).toEqual({ x0: 300, x1: 300 });
    expect(middleOf({ width: 300, layout: "single" }, BOOK)).toBeNull();
    // A page shows its side of the cover, without the spine.
    expect(regionOf(pic, withSpine, "left")).toEqual({ x0: 0, x1: 300 / 620 });
    expect(regionOf(pic, withSpine, "right")).toEqual({ x0: 320 / 620, x1: 1 });
  });

  it("has no page numbers: the inside starts at page 1, and spreads after it still face each other", () => {
    const pics = [{ id: "c", layout: "cover" as const }, { id: "a", layout: "spread" as const }, { id: "b", layout: "single" as const }];
    expect(bookPages(pics, false)).toEqual([{ number: 1, pageId: "a", half: "left" }, { number: 2, pageId: "a", half: "right" }, { number: 3, pageId: "b", half: null }]);
    expect(brokenSpreads(pics.map((p, i) => ({ ...p, number: i + 1 })))).toEqual([]);
    expect(coverPages(pics, "left")).toEqual([{ pageId: "c", side: "front", half: "left" }, { pageId: "c", side: "back", half: "right" }]);
    expect(coverPages(pics.slice(1), "right")).toEqual([]);
    expect(coverFront({ coverFront: null, readingDirection: "ltr" })).toBe("right");
    expect(coverFront({ coverFront: null, readingDirection: "rtl" })).toBe("left");
    expect(coverFront({ coverFront: "left", readingDirection: "ltr" })).toBe("left");
  });

  it("keeps cover text off the spine", () => {
    const pic = { width: 620, height: 270, layout: "cover" as const };
    expect(textPlacement({ x: 280, y: 50, w: 40, h: 20 }, pic, withSpine, 10)).toMatchObject({ crossesFold: true, half: "left" });
    // Clear of the spine but closer than 10 mm to it.
    expect(textPlacement({ x: 325, y: 50, w: 100, h: 20 }, pic, withSpine, 10)).toMatchObject({ crossesFold: false, outsideSafe: true, half: "right" });
    expect(textPlacement({ x: 340, y: 50, w: 100, h: 20 }, pic, withSpine, 10)).toMatchObject({ crossesFold: false, outsideSafe: false });
  });
});

describe("the cover in a story", () => {
  async function story() {
    const db = await openMemoryDb();
    const ctx: Ctx = { db, settings, root: await mkdtemp(join(tmpdir(), "cover-")) };
    const s = await createDraftStory(ctx, "Star Door");
    await setPageSize(ctx, s.id, BOOK);
    await addPages(ctx, s.id, [{ name: "a.png", data: await png(600, 270) }, { name: "b.png", data: await png(600, 270) }, { name: "c.png", data: await png(300, 270) }]);
    const pages = async () => db.select().from(storyPages).where(eq(storyPages.storyId, s.id)).orderBy(storyPages.number);
    return { db, ctx, id: s.id, pages };
  }

  it("goes first, is the only cover, stays first and is not split", async () => {
    const { ctx, id, pages } = await story();
    const [a, b, c] = await pages();
    expect([a!.layout, b!.layout, c!.layout]).toEqual(["spread", "spread", "single"]);
    await setLayout(ctx, id, b!.id, "cover");
    expect((await pages()).map((p) => [p.id, p.layout])).toEqual([[b!.id, "cover"], [a!.id, "spread"], [c!.id, "single"]]);
    // A second cover replaces the first, which becomes a spread again.
    await setLayout(ctx, id, a!.id, "cover");
    expect((await pages()).map((p) => [p.id, p.layout])).toEqual([[a!.id, "cover"], [b!.id, "spread"], [c!.id, "single"]]);
    await expect(reorderPages(ctx, id, [b!.id, a!.id, c!.id])).rejects.toThrow("The cover stays the first picture");
    await reorderPages(ctx, id, [a!.id, c!.id, b!.id]);
    await expect(splitPage(ctx, id, a!.id)).rejects.toThrow("The cover is not split");
    await expect(setLayout(ctx, id, a!.id, "poster" as never)).rejects.toThrow();
    // A new page size detects the inside again but keeps the cover.
    await setPageSize(ctx, id, { widthMm: 210, heightMm: 210 });
    expect((await pages())[0]!.layout).toBe("cover");
  });

  it("keeps its front side and spine in the story, and the preview and check use them", async () => {
    const { db, ctx, id, pages } = await story();
    const w0 = (await publishCheck(db, id, settings.stories)).warnings;
    expect(w0).toContain("The book has no cover yet. If the first picture holds the back and front covers, make it the cover in the Pages step.");
    const [a] = await pages();
    await setLayout(ctx, id, a!.id, "cover");
    await setCover(ctx, id, { coverFront: "left" });
    await expect(setCover(ctx, id, { spineMm: -3 })).rejects.toThrow("The spine is 0 to 200 mm");
    const p = await previewPages(db, id, null);
    expect(p.coverFront).toBe("left");
    expect(p.pageSize).toEqual({ widthMm: 300, heightMm: 270, spineMm: 0 });
    let w = (await publishCheck(db, id, settings.stories)).warnings;
    expect(w.some((x) => x.includes("no cover"))).toBe(false);
    expect(w.some((x) => x.startsWith("The cover is not the shape"))).toBe(false);
    // A 20 mm spine makes the 600 px picture too narrow for the cover.
    await setCover(ctx, id, { spineMm: 20 });
    w = (await publishCheck(db, id, settings.stories)).warnings;
    expect(w).toContain("The cover is not the shape of the back and front covers with a 20 mm spine, so print would crop its edges; crop it to the cover shape.");
    const [row] = await db.select().from(stories).where(eq(stories.id, id));
    expect(row!.settings).toMatchObject({ spineMm: 20, coverFront: "left", pageWidthMm: 300 });
    // Text across the middle of the cover runs across the spine.
    await setCover(ctx, id, { spineMm: 0 });
    const t = await saveText(ctx, id, { pageId: a!.id, style: "Title", text: "Star Door" });
    await placeText(ctx, id, t.id, { x: 250, y: 20, w: 100, h: 50 });
    expect((await publishCheck(db, id, settings.stories)).warnings).toContain("The cover: the text “Star Door” runs across the spine, so it wraps round the book's back.");
    // Saving the story's other settings keeps the cover's.
    await updateStory(ctx, id, { settings: { ...(row!.settings as object), language: "English" } });
    expect((await previewPages(db, id, null)).coverFront).toBe("left");
  });
});
