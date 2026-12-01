import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { openMemoryDb } from "../src/db/client";
import { instances, scenes, storyPages, storyTexts } from "../src/db/schema";
import { M1SettingsSchema } from "../src/settings/schema";
import { addCast } from "../src/server/cast";
import { saveInstance } from "../src/server/scenes";
import { openStoryPage } from "../src/server/story-scenes";
import { addPages, deletePage, deleteText, listTexts, reorderPages, replacePage, saveText, setNoCharacters } from "../src/stories/content";
import { renderTokens, tokenProblems } from "../src/stories/tokens";
import { publishCheck } from "../src/stories/validate";
import { createDraftStory, duplicate, getVersion, publish, restore, type Ctx } from "../src/stories/versions";

const settings = { ...M1SettingsSchema.parse({}), version: 1 };
const png = (w: number, h: number, c = "#888888") => sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer();
async function mask(w: number, h: number) {
  const m = Buffer.alloc(w * h);
  for (let y = 5; y < 20; y++) for (let x = 5; x < 20; x++) m[y * w + x] = 255;
  return sharp(m, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer();
}

describe("story text tokens", () => {
  const slots = { hero: { name: "Saleh", gender: "boy" as const }, friend1: { name: "Dana", gender: "girl" as const } };
  it("renders names, capitals, pronouns and gendered words for each slot", () => {
    expect(renderTokens("{hero} was a happy {hero:boy|girl}. {hero.He} kicked {hero.his} ball; the ball was {hero.hers}.", slots)).toBe("Saleh was a happy boy. He kicked his ball; the ball was his.");
    expect(renderTokens("{friend1.He} told {friend1.himself} that {HERO}'s shirt was {friend1:pink|red}.", slots)).toBe("She told herself that SALEH's shirt was red.");
    expect(renderTokens("ذهب {hero} إلى {hero:ابنه|ابنتها}", { hero: { name: "صالح", gender: "girl" } })).toBe("ذهب صالح إلى ابنتها");
    expect(renderTokens("{dad} stays", slots)).toBe("{dad} stays");
  });
  it("shows the full name where the story asks for it, and the name when the order gives none", () => {
    const named = { hero: { name: "Kian", gender: "boy" as const, fullName: "Kian Madanat" } };
    expect(renderTokens("{hero.full} & the Star: {hero} smiled. {HERO.full}", named)).toBe("Kian Madanat & the Star: Kian smiled. KIAN MADANAT");
    expect(renderTokens("{hero.full} &", slots)).toBe("Saleh &");
    expect(renderTokens("{hero.full} &", { hero: { name: "Kian", gender: "boy", fullName: "  " } })).toBe("Kian &");
    expect(tokenProblems("{hero.full} &", ["hero"])).toEqual([]);
  });
  it("reports tokens that would not render", () => {
    expect(tokenProblems("{hero} and {hero.his} {hero:boy|girl}", ["hero"])).toEqual([]);
    expect(tokenProblems("{dad} and {hero.her} and {hero", ["hero"]).map((p) => p.message)).toEqual([
      "{dad} is not a character in this story", ".her is not a pronoun form (use he, him, his, hers or himself), or .full for the full name", "A brace is not closed, or a token is written wrongly",
    ]);
  });
});

describe("pages and text", () => {
  it("adds, reorders, replaces and deletes pages, and keeps the text with them through publish, restore and duplicate", async () => {
    const db = await openMemoryDb();
    const root = await mkdtemp(join(tmpdir(), "content-"));
    const ctx: Ctx = { db, settings, root };
    const s = await createDraftStory(ctx, "Moon Trip");
    const [a, b, c] = await addPages(ctx, s.id, [{ name: "a.png", data: await png(40, 30, "#ff0000") }, { name: "b.png", data: await png(40, 30, "#00ff00") }, { name: "c.png", data: await png(40, 30, "#0000ff") }]);
    await expect(addPages(ctx, s.id, [{ name: "x.jpg", data: await sharp({ create: { width: 4, height: 4, channels: 3, background: "#000" } }).jpeg().toBuffer() }])).rejects.toThrow(/lossless PNG/);

    await reorderPages(ctx, s.id, [c!.id, a!.id, b!.id]);
    const order = async () => (await db.select().from(storyPages).where(eq(storyPages.storyId, s.id)).orderBy(storyPages.number)).map((p) => p.id);
    expect(await order()).toEqual([c!.id, a!.id, b!.id]);
    await expect(reorderPages(ctx, s.id, [a!.id, b!.id])).rejects.toThrow(/every page once/);

    // A zone on page a: a same-size replacement keeps it; a new size drops it.
    const hero = await addCast(db, s.id, { name: "Hero", role: "main" });
    const opened = await openStoryPage(db, settings, a!.id, root);
    await saveInstance(db, settings, opened.sceneId, { kind: "character", slotKey: hero.tag, castId: hero.id }, await mask(40, 30), root);
    expect(await replacePage(ctx, s.id, a!.id, await png(40, 30, "#ff8800"))).toEqual({ keptZones: true });
    expect((await readFile((await db.select().from(scenes).where(eq(scenes.id, opened.sceneId)))[0]!.originalPath)).equals(await png(40, 30, "#ff8800"))).toBe(true);
    expect(await replacePage(ctx, s.id, a!.id, await png(80, 60, "#ff8800"))).toEqual({ keptZones: false });
    expect(await db.select().from(instances).where(eq(instances.sceneId, opened.sceneId))).toHaveLength(0);
    expect((await db.select().from(storyPages).where(eq(storyPages.id, a!.id)))[0]).toMatchObject({ width: 80, height: 60 });

    // Text on pages; deleting a page takes its text and renumbers the rest.
    const t1 = await saveText(ctx, s.id, { pageId: c!.id, style: "Title", text: "{hero}'s Moon Trip" });
    await saveText(ctx, s.id, { pageId: b!.id, style: "Narration", text: "{hero.He} looked up." });
    const extra = await saveText(ctx, s.id, { pageId: a!.id, style: "Narration", text: "gone soon" });
    await saveText(ctx, s.id, { id: t1.id, pageId: c!.id, style: "Title", text: "{HERO} and the Moon" });
    await deleteText(ctx, s.id, extra.id);
    await saveText(ctx, s.id, { pageId: a!.id, style: "Narration", text: "on page a" });
    await deletePage(ctx, s.id, a!.id);
    expect(await order()).toEqual([c!.id, b!.id]);
    expect((await db.select().from(storyPages).where(eq(storyPages.storyId, s.id)).orderBy(storyPages.number)).map((p) => p.number)).toEqual([1, 2]);
    expect((await listTexts(db, s.id)).map((t) => t.text)).toEqual(["{HERO} and the Moon", "{hero.He} looked up."]);

    // A wrong token blocks publishing; mapping is done by marking both pages as having no characters.
    await setNoCharacters(ctx, s.id, c!.id, true);
    await setNoCharacters(ctx, s.id, b!.id, true);
    const bad = await saveText(ctx, s.id, { pageId: b!.id, style: "Dialogue", text: "{mum} waved" });
    expect((await publishCheck(db, s.id)).problems).toEqual([{ code: "bad-token", page: 2, message: "Page 2 text: {mum} is not a character in this story." }]);
    await deleteText(ctx, s.id, bad.id);
    await publish(ctx, s.id);
    expect((await getVersion(db, s.id, 1)).snapshot.texts.map((t) => [t.pageId, t.text])).toEqual([[c!.id, "{HERO} and the Moon"], [b!.id, "{hero.He} looked up."]]);

    // Restore brings the text back; duplicate copies it onto the copy's pages.
    await saveText(ctx, s.id, { pageId: b!.id, style: "Narration", text: "draft only" });
    await restore(ctx, s.id, 1);
    expect((await listTexts(db, s.id)).map((t) => t.text)).toEqual(["{HERO} and the Moon", "{hero.He} looked up."]);
    const copy = await duplicate(ctx, s.id);
    const copied = await listTexts(db, copy.id);
    expect(copied.map((t) => t.text)).toEqual(["{HERO} and the Moon", "{hero.He} looked up."]);
    expect(copied.every((t) => t.pageId.startsWith(copy.id))).toBe(true);
    expect((await db.select().from(storyTexts)).length).toBe(4);
  });
});
