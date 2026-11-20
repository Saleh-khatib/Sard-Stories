import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { openMemoryDb } from "../src/db/client";
import { headDetections, stories, storyPages } from "../src/db/schema";
import { M1SettingsSchema } from "../src/settings/schema";
import { bookPages, brokenSpreads, cropToShape, fitLayout, guessPageSize, parsePageSize } from "../src/stories/book";
import { compareVersions } from "../src/stories/compare-server";
import { addPages, cropPage, setLayout, setPageSize, splitPage } from "../src/stories/content";
import { previewPages } from "../src/stories/library";
import { publishCheck } from "../src/stories/validate";
import { createDraftStory, getVersion, publish, updateStory, type Ctx } from "../src/stories/versions";

const settings = { ...M1SettingsSchema.parse({}), version: 1 };
const tol = settings.stories.shapeTolerance;
const BOOK = { widthMm: 300, heightMm: 270 };

/** A picture with a different colour in every pixel, so any shift or resample shows. */
async function picture(width: number, height: number) {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 3; raw[i] = x % 256; raw[i + 1] = y % 256; raw[i + 2] = (x * 7 + y * 13) % 256; }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}
const pixels = async (src: Buffer | string, region?: { left: number; top: number; width: number; height: number }) => {
  const img = sharp(typeof src === "string" ? await readFile(src) : src);
  return (region ? img.extract(region) : img).removeAlpha().raw().toBuffer();
};

async function story(name = "Star Door") {
  const db = await openMemoryDb();
  const root = await mkdtemp(join(tmpdir(), "book-"));
  const ctx: Ctx = { db, settings, root };
  const s = await createDraftStory(ctx, name);
  const pages = async () => db.select().from(storyPages).where(eq(storyPages.storyId, s.id)).orderBy(storyPages.number);
  const storySettings = async () => (await db.select().from(stories).where(eq(stories.id, s.id)))[0]!.settings as Record<string, unknown>;
  return { db, ctx, id: s.id, pages, storySettings };
}

describe("book layout rules", () => {
  it("tells a spread from a single page by its shape", () => {
    // The 4K Christmas spread: 4096 × 1842 is two 300 × 270 mm pages side by side, 0.06% off.
    expect(fitLayout(4096, 1842, BOOK, tol)).toMatchObject({ layout: "spread", fits: true });
    expect(fitLayout(2048, 1842, BOOK, tol)).toMatchObject({ layout: "single", fits: true });
    expect(fitLayout(1080, 1080, BOOK, tol)).toMatchObject({ layout: "single", fits: false });
    expect(fitLayout(1080, 1080, { widthMm: 210, heightMm: 210 }, tol)).toMatchObject({ layout: "single", fits: true });
  });

  it("picks the listed page size most pictures fit", () => {
    const sizes = settings.stories.pageSizes.map(parsePageSize).filter((x) => !!x);
    expect(guessPageSize([{ width: 4096, height: 1842 }], sizes, tol)).toEqual(BOOK);
    expect(guessPageSize([{ width: 1080, height: 1080 }, { width: 1080, height: 1080 }], sizes, tol)).toEqual({ widthMm: 210, heightMm: 210 });
    expect(guessPageSize([{ width: 1000, height: 100 }], sizes, tol)).toBeNull();
  });

  it("crops to the centred largest rectangle of the right shape", () => {
    expect(cropToShape(1000, 300, BOOK, "spread")).toEqual({ left: 166, top: 0, width: 667, height: 300 });
    expect(cropToShape(400, 600, BOOK, "single")).toEqual({ left: 0, top: 120, width: 400, height: 360 });
  });

  it("numbers book pages and finds spreads that fall across a page turn", () => {
    const pics = [{ id: "a", number: 1, layout: "spread" as const }, { id: "b", number: 2, layout: "single" as const }, { id: "c", number: 3, layout: "spread" as const }];
    expect(bookPages(pics, false)).toEqual([
      { number: 1, pageId: "a", half: "left" }, { number: 2, pageId: "a", half: "right" }, { number: 3, pageId: "b", half: null },
      { number: 4, pageId: "c", half: "left" }, { number: 5, pageId: "c", half: "right" },
    ]);
    expect(bookPages(pics, true)[0]).toEqual({ number: 1, pageId: "a", half: "right" });
    expect(brokenSpreads(pics)).toEqual([{ pageId: "c", number: 3, bookPages: [4, 5] }]);
  });
});

describe("spreads in a story", () => {
  it("detects the page size and spreads on import, and splits them at the fold in the preview data", async () => {
    const { db, ctx, id, pages, storySettings } = await story();
    await addPages(ctx, id, [{ name: "s1.png", data: await picture(600, 270) }, { name: "p2.png", data: await picture(300, 270) }]);
    expect(await storySettings()).toMatchObject({ pageWidthMm: 300, pageHeightMm: 270 });
    expect((await pages()).map((p) => p.layout)).toEqual(["spread", "single"]);
    const preview = await previewPages(db, id, null);
    expect(preview.pageSize).toEqual({ ...BOOK, spineMm: 0 });
    expect(preview.pages.map((p) => p.layout)).toEqual(["spread", "single"]);

    // A different page size detects every page again.
    await setPageSize(ctx, id, { widthMm: 600, heightMm: 270 });
    expect((await pages()).map((p) => p.layout)).toEqual(["single", "single"]);
  });

  it("splits a sheet into its two halves, pixel for pixel, in reading order", async () => {
    const { ctx, id, pages } = await story();
    const data = await picture(601, 270);
    await addPages(ctx, id, [{ name: "two.png", data }]);
    const [p] = await pages();
    await splitPage(ctx, id, p!.id);
    const [a, b] = await pages();
    expect([a!.id, a!.width, b!.width, a!.layout, b!.layout]).toEqual([p!.id, 300, 301, "single", "single"]);
    expect((await pixels(a!.imagePath)).equals(await pixels(data, { left: 0, top: 0, width: 300, height: 270 }))).toBe(true);
    expect((await pixels(b!.imagePath)).equals(await pixels(data, { left: 300, top: 0, width: 301, height: 270 }))).toBe(true);

    // Right to left: the right half is read first.
    const r = await story("Arabic");
    await updateStory(r.ctx, r.id, { settings: { readingDirection: "rtl" } });
    await addPages(r.ctx, r.id, [{ name: "two.png", data }]);
    await splitPage(r.ctx, r.id, (await r.pages())[0]!.id);
    const [first] = await r.pages();
    expect((await pixels(first!.imagePath)).equals(await pixels(data, { left: 300, top: 0, width: 301, height: 270 }))).toBe(true);
  });

  it("crops a picture to the page shape without changing the pixels it keeps", async () => {
    const { ctx, id, pages } = await story();
    const data = await picture(700, 270); // a spread, 17% too wide
    await addPages(ctx, id, [{ name: "wide.png", data }, { name: "page.png", data: await picture(300, 270) }]);
    const [p] = await pages();
    expect(p!.layout).toBe("spread");
    expect((await publishCheck(ctx.db, id, settings.stories)).pages[0]!.fitsPage).toBe(false);
    const r = await cropPage(ctx, id, p!.id);
    expect(r).toEqual({ width: 600, height: 270, keptZones: false });
    const [after] = await pages();
    expect((await pixels(after!.imagePath)).equals(await pixels(data, { left: 50, top: 0, width: 600, height: 270 }))).toBe(true);
    const check = await publishCheck(ctx.db, id, settings.stories);
    expect(check.pages[0]!.fitsPage).toBe(true);
    expect(check.warnings.some((w) => w.includes("shape"))).toBe(false);
  });

  it("warns when a spread would print across a page turn, and keeps layouts in versions", async () => {
    const { ctx, id, pages } = await story();
    await addPages(ctx, id, [{ name: "p1.png", data: await picture(300, 270) }, { name: "s2.png", data: await picture(600, 270) }]);
    const check = await publishCheck(ctx.db, id, settings.stories);
    expect(check.warnings).toContain("Page 2 is a spread but falls on book pages 2–3, across a page turn. Add or remove a single page before it.");

    // Published versions keep each page's layout; compare reports a change.
    const [, spread] = await pages();
    for (const p of await pages()) await (await import("../src/stories/content")).setNoCharacters(ctx, id, p.id, true);
    const { addCast } = await import("../src/server/cast");
    await addCast(ctx.db, id, { name: "Hero", role: "main" });
    await publish(ctx, id);
    expect((await getVersion(ctx.db, id, 1)).snapshot.pages.map((p) => p.layout)).toEqual(["single", "spread"]);
    await setLayout(ctx, id, spread!.id, "single");
    const c = await compareVersions(ctx, id, 1, "working");
    expect(c.pages[1]!.changes).toEqual(["Now a single page"]);
  });

  it("warns when a detected face sits in the fold of a spread", async () => {
    const { db, ctx, id, pages } = await story();
    await addPages(ctx, id, [{ name: "s1.png", data: await picture(600, 270) }]);
    const [p] = await pages();
    // 15 mm gutter on 300 mm pages: 7.5 mm each side of the fold, 7.5 px on this 600 px spread.
    const head = (hid: string, box: [number, number, number, number], ignored = false) => ({ id: hid, storyId: id, pageId: p!.id, box, score: 0.9, maskPath: "m.png", cropPath: "c.png", embedding: [1], ignored });
    await db.insert(headDetections).values([head("in-fold", [295, 40, 340, 90]), head("clear", [100, 40, 150, 90]), head("just-clear", [308, 40, 350, 90]), head("ignored", [280, 40, 320, 90], true)]);
    await db.update(stories).set({ detectedAt: new Date().toISOString() }).where(eq(stories.id, id));
    expect((await publishCheck(db, id, settings.stories)).warnings).toContain("Page 1: a face sits in the fold, where the binding hides it.");
    expect((await publishCheck(db, id, { ...settings.stories, gutterMm: 0 })).warnings.some((w) => w.includes("fold"))).toBe(false);
  });
});
