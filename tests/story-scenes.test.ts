import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/db/client";
import { M1SettingsSchema } from "../src/settings/schema";
import { addCast, assignHeads, createStory, detectStory, getStory } from "../src/server/cast";
import { getSceneDetail } from "../src/server/scenes";
import { importCastHeads, openStoryPage, storyScenes } from "../src/server/story-scenes";

const settings = { ...M1SettingsSchema.parse({}), version: 1 };
const W = 64;

async function page() {
  return sharp({ create: { width: W, height: W, channels: 3, background: "#cccccc" } }).png().toBuffer();
}
/** A square head mask at x0..x0+16. */
async function mask(x0: number) {
  const m = Buffer.alloc(W * W);
  for (let y = 10; y < 26; y++) for (let x = x0; x < x0 + 16; x++) m[y * W + x] = 255;
  return (await sharp(m, { raw: { width: W, height: W, channels: 1 } }).png().toBuffer()).toString("base64");
}
// Three heads per page: two apart, and a third that touches the first.
const fakeFetch = (async (url: string) => {
  if (String(url).endsWith("/heads")) return new Response(JSON.stringify({ width: W, height: W, heads: [
    { box: [4, 10, 20, 26], score: 0.9, maskPng: await mask(4) },
    { box: [40, 10, 56, 26], score: 0.9, maskPng: await mask(40) },
    { box: [12, 10, 28, 26], score: 0.8, maskPng: await mask(12) },
  ] }));
  if (String(url).endsWith("/embed")) return new Response(JSON.stringify({ embeddings: [[1, 0], [0, 1], [1, 0.1]] }));
  throw new Error(`unexpected ${url}`);
}) as unknown as typeof fetch;

describe("story pages as scenes", () => {
  it("opens a page once, copies it byte for byte and brings the tagged Cast heads in as instances", async () => {
    const db = await openMemoryDb();
    const root = await mkdtemp(join(tmpdir(), "story-scenes-"));
    const png = await page();
    const story = await createStory(db, { name: "Cup", pages: [1, 2].map((n) => ({ number: n, data: png })), root });
    await detectStory(db, settings.masking, story.id, { root, fetchImpl: fakeFetch });
    const hero = await addCast(db, story.id, { name: "Saleh" });
    const teen = await addCast(db, story.id, { name: "Saleh at 16", parentId: hero.id, ageYears: 16 });
    const dad = await addCast(db, story.id, { name: "Dad" });
    const d = (await getStory(db, story.id))!;
    const p1 = d.heads.filter((h) => h.page === 1).sort((a, b) => a.box[0] - b.box[0]);
    await assignHeads(db, [p1[0]!.id], { castId: teen.id }); // x 4
    await assignHeads(db, [p1[2]!.id], { castId: dad.id }); // x 40
    await assignHeads(db, [p1[1]!.id], { castId: dad.id }); // x 12, touches the first
    await assignHeads(db, [d.heads.find((h) => h.page === 2)!.id], { ignored: true });

    let pages = await storyScenes(db, story.id);
    expect(pages.map((p) => [p.number, p.sceneId, p.taggedHeads])).toEqual([[1, null, 3], [2, null, 0]]);

    const opened = await openStoryPage(db, settings, d.pages[0]!.id, root);
    expect(opened).toMatchObject({ created: true, added: 2 });
    expect(opened.skipped).toEqual([{ name: "Dad", reason: "already on the page, or touching another mask" }]);

    const scene = (await getSceneDetail(db, opened.sceneId, settings))!;
    expect(scene.scene.storyPageId).toBe(d.pages[0]!.id);
    // the age's stage and the person's tag go to the instance
    expect(scene.instances.map((i) => [i.kind, i.slotKey, i.ageStage, i.view])).toEqual([["character", "saleh", "teen", "front"], ["character", "dad", "child", "front"]]);
    const stored = await readFile(join(root, "scenes", opened.sceneId, "original.png"));
    expect(stored.equals(png)).toBe(true);

    // opening again returns the same scene; bringing heads in again adds nothing
    expect(await openStoryPage(db, settings, d.pages[0]!.id, root)).toMatchObject({ sceneId: opened.sceneId, created: false, added: 0 });
    expect((await importCastHeads(db, settings, opened.sceneId, root)).added).toBe(0);

    pages = await storyScenes(db, story.id);
    expect(pages[0]).toMatchObject({ sceneId: opened.sceneId, characters: 2, taggedHeads: 3 });
  });
});
