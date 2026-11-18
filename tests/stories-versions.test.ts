import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { openMemoryDb } from "../src/db/client";
import { instances, orders, scenes, stories, storyPages, storyVersions } from "../src/db/schema";
import { createOrder } from "../src/orders/service";
import { M1SettingsSchema } from "../src/settings/schema";
import { addCast, createStory, updateCast } from "../src/server/cast";
import { saveInstance } from "../src/server/scenes";
import { openStoryPage } from "../src/server/story-scenes";
import { activity, history } from "../src/stories/events";
import { libraryRows, libraryStats, needsAttention, previewPages, queryLibrary, storyOrders } from "../src/stories/library";
import { gridOf } from "../src/stories/snapshot";
import { publishCheck } from "../src/stories/validate";
import { PublishBlocked, archive, createDraftStory, deleteDraftStory, duplicate, getVersion, listVersions, publish, restore, saveStep, scenesForVersion, touchDraft, unarchive, updateStory, type Ctx } from "../src/stories/versions";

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
  const root = await mkdtemp(join(tmpdir(), "stories-"));
  const ctx: Ctx = { db, settings, root };
  const s = await createStory(db, { name: "Soccer Star", pages: [{ number: 1, data: await png("#cc8844") }, { number: 2, data: await png("#4488cc") }], root });
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, s.id)).orderBy(storyPages.number);
  return { db, root, ctx, storyId: s.id, pages };
}

/** Draw a zone on a page for a character, as the mapping workspace will. */
async function zone(ctx: Ctx, pageId: string, castId: string, tag: string, anchor: string, at: [number, number, number, number]) {
  const opened = await openStoryPage(ctx.db, settings, pageId, ctx.root);
  return saveInstance(ctx.db, settings, opened.sceneId, { kind: "character", slotKey: tag, castId, anchor }, await mask(...at), ctx.root);
}

describe("grid cells", () => {
  it("names the 10 by 10 cells a rectangle covers", () => {
    expect(gridOf({ x: 0, y: 0, w: 10, h: 8 }, 100, 80)).toBe("A1");
    expect(gridOf({ x: 20, y: 16, w: 30, h: 24 }, 100, 80)).toBe("C3:E5");
    expect(gridOf({ x: 95, y: 75, w: 50, h: 50 }, 100, 80)).toBe("J10");
  });
});

describe("story versions", () => {
  it("publishes only a complete story, and freezes each version with its own files", async () => {
    const { db, root, ctx, storyId, pages } = await setup();
    expect((await db.select().from(stories).where(eq(stories.id, storyId)))[0]).toMatchObject({ status: "draft", currentVersion: null, draftVersion: 1 });

    // Not ready: no main character, no zones.
    let check = await publishCheck(db, storyId);
    expect(check.ok).toBe(false);
    expect(check.problems.map((p) => p.code).sort()).toEqual(["no-main", "unmapped", "unmapped"]);
    await expect(publish(ctx, storyId)).rejects.toBeInstanceOf(PublishBlocked);

    const hero = await addCast(db, storyId, { name: "Hero", role: "main" });
    const dad = await addCast(db, storyId, { name: "Dad", role: "secondary" });
    await zone(ctx, pages[0]!.id, hero.id, hero.tag, "boy kicking the ball", [20, 16, 30, 24]);
    await db.update(storyPages).set({ noCharacters: true }).where(eq(storyPages.id, pages[1]!.id));
    await updateStory(ctx, storyId, { settings: { artStyle: "Watercolour", ageMin: 3, ageMax: 5, language: "English", tags: ["Sport"] } });
    check = await publishCheck(db, storyId);
    expect(check).toMatchObject({ ok: true, problems: [] });
    expect(check.warnings[0]).toMatch(/never detected/);

    expect(await publish(ctx, storyId, "first")).toEqual({ version: 1 });
    expect((await db.select().from(stories).where(eq(stories.id, storyId)))[0]).toMatchObject({ status: "published", currentVersion: 1, draftVersion: null });
    const v1 = await getVersion(db, storyId, 1);
    expect(v1.snapshot.zones).toEqual([expect.objectContaining({ characterId: hero.id, slotKey: hero.tag, anchor: "boy kicking the ball", grid: "C3:E5", rect: { x: 20, y: 16, w: 30, h: 24 } })]);
    expect(v1.snapshot.characters.map((c) => [c.name, c.role])).toEqual([["Hero", "main"], ["Dad", "secondary"]]);
    expect(v1.snapshot.settings).toMatchObject({ artStyle: "Watercolour", ageMin: 3, ageMax: 5 });
    // The version folder holds its own copies of the pages, the masks and story.json.
    const dir = join(root, "stories", storyId, "versions", "v1");
    expect(JSON.parse(await readFile(join(dir, "story.json"), "utf8")).zones).toHaveLength(1);
    expect((await readFile(join(dir, v1.snapshot.pages[0]!.image))).equals(await readFile(pages[0]!.imagePath))).toBe(true);
    expect(existsSync(join(dir, v1.snapshot.zones[0]!.mask))).toBe(true);
    // One frozen scene per page, which is what orders render.
    const frozen = await scenesForVersion(db, storyId, 1);
    expect(frozen).toEqual([`${storyId}-v1-p1`, `${storyId}-v1-p2`]);
    const frozenZones = await db.select().from(instances).where(eq(instances.sceneId, frozen[0]!));
    expect(frozenZones).toEqual([expect.objectContaining({ maskPath: join(dir, v1.snapshot.zones[0]!.mask), castId: hero.id })]);
    await expect(publish(ctx, storyId)).rejects.toThrow(/Nothing new to publish/);

    // An order keeps v1.
    await createOrder(db, { id: "order-1", name: "Order", settingsVersion: 1, sceneIds: frozen, child: { name: "Ali", gender: "boy", photoPath: "x.png" }, story: { storyId, storyVersion: 1 } });

    // Editing the published story starts draft v2; v1 stays live and unchanged.
    await touchDraft(db, storyId);
    await zone(ctx, pages[0]!.id, dad.id, dad.tag, "man on the left", [60, 8, 20, 20]);
    expect((await db.select().from(stories).where(eq(stories.id, storyId)))[0]).toMatchObject({ status: "published", currentVersion: 1, draftVersion: 2 });
    expect((await getVersion(db, storyId, 1)).snapshot.zones).toHaveLength(1);
    expect(await publish(ctx, storyId)).toEqual({ version: 2 });
    expect((await getVersion(db, storyId, 2)).snapshot.zones).toHaveLength(2);
    expect((await getVersion(db, storyId, 1)).snapshot.zones).toHaveLength(1);
    expect((await db.select().from(orders).where(eq(orders.id, "order-1")))[0]).toMatchObject({ storyId, storyVersion: 1 });
    expect(await scenesForVersion(db, storyId, 1)).toEqual(frozen);
    expect(existsSync(join(dir, v1.snapshot.zones[0]!.mask))).toBe(true);
    expect((await listVersions(db, storyId)).map((v) => [v.number, v.live, v.zones, v.basedOn])).toEqual([[2, true, 2, 1], [1, false, 1, null]]);

    // Restore v1: a new draft v3 with v1's zones; v2 stays live; unpublished work would be kept first.
    await updateCast(db, dad.id, { notes: "unpublished change" });
    await touchDraft(db, storyId);
    const r = await restore(ctx, storyId, 1);
    expect(r.draftVersion).toBe(3);
    expect(r.autosave).toMatch(/-auto-/);
    expect((await db.select().from(storyVersions).where(eq(storyVersions.kind, "autosave")))).toHaveLength(1);
    expect((await db.select().from(stories).where(eq(stories.id, storyId)))[0]).toMatchObject({ status: "published", currentVersion: 2, draftVersion: 3 });
    const working = await publishCheck(db, storyId);
    expect(working.pages.map((p) => p.zones)).toEqual([1, 0]);
    expect((await getVersion(db, storyId, 2)).snapshot.zones).toHaveLength(2);

    // Published stories are archived, never deleted.
    await expect(deleteDraftStory(ctx, storyId)).rejects.toThrow(/Archive it instead/);
    await archive(ctx, storyId);
    expect((await db.select().from(stories).where(eq(stories.id, storyId)))[0]!.status).toBe("archived");
    await expect(publish(ctx, storyId)).rejects.toThrow(/Unarchive/);
    await unarchive(ctx, storyId);
    expect((await db.select().from(stories).where(eq(stories.id, storyId)))[0]!.status).toBe("published");

    // Every action is in the history, newest first.
    expect((await history(db, storyId)).map((e) => e.action).reverse()).toEqual(["created", "published", "draft_started", "published", "draft_started", "restored", "archived", "unarchived"]);
  });

  it("duplicates into a new draft with its own copies, and deletes only never-published drafts", async () => {
    const { db, root, ctx, storyId, pages } = await setup();
    const hero = await addCast(db, storyId, { name: "Hero", role: "main" });
    await zone(ctx, pages[0]!.id, hero.id, hero.tag, "centre", [10, 10, 20, 20]);
    const copy = await duplicate(ctx, storyId, "Soccer Star, Arabic");
    const row = (await db.select().from(stories).where(eq(stories.id, copy.id)))[0]!;
    expect(row).toMatchObject({ name: "Soccer Star, Arabic", status: "draft", currentVersion: null, draftVersion: 1 });
    const check = await publishCheck(db, copy.id);
    expect(check.pages.map((p) => p.zones)).toEqual([1, 0]);
    const copiedZone = (await db.select().from(instances)).find((i) => i.anchor === "centre" && i.id !== (row.id));
    expect(copiedZone).toBeDefined();
    const copyPages = await db.select().from(storyPages).where(eq(storyPages.storyId, copy.id));
    expect(copyPages.every((p) => p.imagePath.includes(copy.id))).toBe(true);
    expect((await history(db, storyId))[0]).toMatchObject({ action: "duplicated" });
    expect((await history(db, copy.id))[0]).toMatchObject({ action: "created", summary: "Created as a copy of Soccer Star" });

    await deleteDraftStory(ctx, copy.id);
    expect(await db.select().from(stories).where(eq(stories.id, copy.id))).toHaveLength(0);
    expect(existsSync(join(root, "stories", copy.id))).toBe(false);
    expect(await db.select().from(scenes).where(eq(scenes.storyPageId, copyPages[0]!.id))).toHaveLength(0);
    // The log still reads after the story is gone.
    expect((await activity(db, 5))[0]).toMatchObject({ storyId: copy.id, storyName: "Soccer Star, Arabic", action: "deleted" });
  });
});

describe("library", () => {
  it("lists, filters, sorts and counts stories, and says what needs attention", async () => {
    const { db, ctx, storyId, pages } = await setup();
    const hero = await addCast(db, storyId, { name: "Hero", role: "main" });
    await zone(ctx, pages[0]!.id, hero.id, hero.tag, "centre", [10, 10, 20, 20]);
    await db.update(storyPages).set({ noCharacters: true }).where(eq(storyPages.id, pages[1]!.id));
    await updateStory(ctx, storyId, { settings: { artStyle: "Cartoon", ageMin: 5, ageMax: 8, language: "Arabic", tags: ["Sport"] } });
    await publish(ctx, storyId);
    const draft = await createDraftStory(ctx, "Bedtime Moon");
    await saveStep(ctx, draft.id, "pages", "the pages");
    await createOrder(db, { id: "o1", name: "o", settingsVersion: 1, sceneIds: [], child: { name: "A", gender: "girl", photoPath: "p.png" }, story: { storyId, storyVersion: 1 } });

    const rows = await libraryRows(db);
    expect(rows.find((r) => r.id === storyId)).toMatchObject({ status: "published", currentVersion: 1, pages: 2, characters: 1, orders: 1 });
    expect(rows.find((r) => r.id === draft.id)).toMatchObject({ status: "draft", draftStep: "pages", pages: 0, cover: null });
    expect(queryLibrary(rows, { status: "draft" }).map((r) => r.name)).toEqual(["Bedtime Moon"]);
    expect(queryLibrary(rows, { search: "sport" }).map((r) => r.name)).toEqual(["Soccer Star"]);
    expect(queryLibrary(rows, { age: 6, language: "Arabic", artStyle: "Cartoon" }).map((r) => r.name)).toEqual(["Soccer Star"]);
    expect(queryLibrary(rows, { age: 2 }).map((r) => r.name)).toEqual(["Bedtime Moon"]);
    expect(queryLibrary(rows, { sort: "mostOrdered" })[0]!.name).toBe("Soccer Star");
    expect(await libraryStats(db, rows)).toEqual({ stories: 2, drafts: 1, published: 1, archived: 0, orders: 1 });
    expect(await needsAttention(db, rows)).toEqual([{ storyId: draft.id, name: "Bedtime Moon", kind: "draft", detail: "Draft, stopped at the pages step" }]);
    expect((await activity(db, 3)).map((e) => `${e.storyName}: ${e.action}`)).toEqual(["Bedtime Moon: step_saved", "Bedtime Moon: created", "Soccer Star: published"]);

    // A story's orders with their version; previews of the live version and of the working copy.
    expect(await storyOrders(db, storyId)).toEqual([expect.objectContaining({ id: "o1", storyVersion: 1, child: "A" })]);
    const live = await previewPages(db, storyId, 1);
    expect(live).toMatchObject({ name: "Soccer Star", version: 1, readingDirection: "ltr" });
    expect(live.pages.map((p) => p.number)).toEqual([1, 2]);
    expect(live.pages[0]!.url).toMatch(/\/versions\/v1\/assets\/pages\/p001\.png$/);
    const working = await previewPages(db, storyId, null);
    expect(working.version).toBeNull();
    expect(working.pages[0]!.url).toMatch(/\/pages\/p01\.png$/);
  });
});
