import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { openMemoryDb } from "../src/db/client";
import { storyPages } from "../src/db/schema";
import { M1SettingsSchema } from "../src/settings/schema";
import { addCast, updateCast } from "../src/server/cast";
import { saveInstance } from "../src/server/scenes";
import { openStoryPage } from "../src/server/story-scenes";
import { compareVersions, parseSideRef } from "../src/stories/compare-server";
import { addPages, deletePage, replacePage, saveText, setNoCharacters } from "../src/stories/content";
import { createDraftStory, publish, updateStory, type Ctx } from "../src/stories/versions";

const settings = { ...M1SettingsSchema.parse({}), version: 1 };
const W = 100, H = 80;
const png = (shade: string) => sharp({ create: { width: W, height: H, channels: 3, background: shade } }).png().toBuffer();
async function mask(x0: number, y0: number, w: number, h: number) {
  const m = Buffer.alloc(W * H);
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) m[y * W + x] = 255;
  return sharp(m, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
}

async function setup() {
  const db = await openMemoryDb();
  const root = await mkdtemp(join(tmpdir(), "compare-"));
  const ctx: Ctx = { db, settings, root };
  const s = await createDraftStory(ctx, "Moon Trip");
  await addPages(ctx, s.id, [{ name: "p1.png", data: await png("#cc8844") }, { name: "p2.png", data: await png("#4488cc") }, { name: "p3.png", data: await png("#44cc88") }]);
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, s.id)).orderBy(storyPages.number);
  const hero = await addCast(db, s.id, { name: "Hero", role: "main" });
  const opened = await openStoryPage(db, settings, pages[0]!.id, root);
  await saveInstance(db, settings, opened.sceneId, { kind: "character", slotKey: hero.tag, castId: hero.id, anchor: "waving" }, await mask(20, 16, 30, 24), root);
  for (const p of pages.slice(1)) await setNoCharacters(ctx, s.id, p.id, true);
  await saveText(ctx, s.id, { pageId: pages[0]!.id, style: "Narration", text: "{hero} looked up." });
  await updateStory(ctx, s.id, { settings: { artStyle: "Watercolour", language: "English", tags: ["Bedtime"] } });
  await publish(ctx, s.id);
  return { db, root, ctx, storyId: s.id, pages, hero };
}

describe("comparing versions", () => {
  it("finds no differences between a version and its unchanged working copy", async () => {
    const { ctx, storyId } = await setup();
    const c = await compareVersions(ctx, storyId, 1, "working");
    expect(c).toMatchObject({ a: "v1", b: "Working copy", story: [], counts: { same: 3, changed: 0, added: 0, removed: 0 } });
  });

  it("lists story, page, zone and text changes, in the newer version's reading order", async () => {
    const { db, ctx, storyId, pages, hero } = await setup();
    await updateStory(ctx, storyId, { name: "Moon Trip 2", settings: { artStyle: "Cartoon", language: "English", tags: ["Bedtime", "Adventure"] } });
    await updateCast(db, hero.id, { name: "Star" });
    await replacePage(ctx, storyId, pages[0]!.id, await png("#ffffff")); // same size: zones stay, the image is new
    await saveText(ctx, storyId, { pageId: pages[1]!.id, style: "Title", text: "The End" });
    await deletePage(ctx, storyId, pages[1]!.id);
    await addPages(ctx, storyId, [{ name: "p4.png", data: await png("#000000") }]);

    const c = await compareVersions(ctx, storyId, 1, "working");
    expect(c.b).toBe("Draft v2");
    expect(c.story).toEqual(expect.arrayContaining([
      "Renamed “Moon Trip” → “Moon Trip 2”", "Art style: Watercolour → Cartoon", "Tags: Bedtime → Bedtime, Adventure", "Character renamed “Hero” → “Star”",
    ]));
    // Page 2 is gone (shown where it was), page 3 moved up, a new page 3 was added.
    expect(c.pages.map((d) => [d.status, d.a?.number ?? null, d.b?.number ?? null])).toEqual([
      ["changed", 1, 1], ["removed", 2, null], ["changed", 3, 2], ["added", null, 3],
    ]);
    expect(c.pages[0]!.changes).toEqual(["New image, same size"]);
    expect(c.pages[2]!.changes).toEqual(["Moved from page 3 to page 2"]);
    expect(c.counts).toEqual({ same: 0, changed: 2, added: 1, removed: 1 });
    // Both sides point at real files: the version's frozen copy and the working page.
    expect(c.pages[0]!.a!.url).toMatch(/versions\/v1\/assets\/pages\/p001\.png$/);
    expect(c.pages[0]!.b!.url).not.toMatch(/versions/);
  });

  it("compares two published versions and reports zone and text edits", async () => {
    const { db, ctx, storyId, pages, hero } = await setup();
    const opened = await openStoryPage(db, settings, pages[0]!.id, ctx.root);
    await saveInstance(db, settings, opened.sceneId, { kind: "character", slotKey: hero.tag, castId: hero.id, anchor: "jumping" }, await mask(60, 40, 20, 20), ctx.root);
    await saveText(ctx, storyId, { pageId: pages[2]!.id, style: "Narration", text: "Goodnight, {hero}." });
    await publish(ctx, storyId);
    const c = await compareVersions(ctx, storyId, 1, 2);
    expect(c).toMatchObject({ a: "v1", b: "v2", counts: { same: 1, changed: 2 } });
    expect(c.pages[0]!.changes).toEqual(["Zone added: Hero at G6:H8"]);
    expect(c.pages[2]!.changes).toEqual(["Text added (Narration): “Goodnight, {hero}.”"]);
  });

  it("refuses the same version twice and a bad reference", async () => {
    const { ctx, storyId } = await setup();
    await expect(compareVersions(ctx, storyId, 1, 1)).rejects.toThrow(/two different/);
    await expect(compareVersions(ctx, storyId, 1, 9)).rejects.toThrow(/v9 not found/);
    expect(() => parseSideRef("x")).toThrow();
    expect(parseSideRef("working")).toBe("working");
    expect(parseSideRef("3")).toBe(3);
  });
});
