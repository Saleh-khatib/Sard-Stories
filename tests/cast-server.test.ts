import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { openMemoryDb } from "../src/db/client";
import { addCast, assignHeads, createStory, detectStory, getStory, listStories, removeCast, suggestStory, tuneStory } from "../src/server/cast";
import { MaskingSchema } from "../src/settings/schema";

const settings = MaskingSchema.parse({ castMatchMin: 0.5, castMatchMargin: 0.02, castTuneMinTagged: 3 });

async function page() {
  return sharp({ create: { width: 64, height: 64, channels: 3, background: "#cccccc" } }).png().toBuffer();
}
async function maskPng() {
  const m = Buffer.alloc(64 * 64);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) m[y * 64 + x] = 255;
  return (await sharp(m, { raw: { width: 64, height: 64, channels: 1 } }).png().toBuffer()).toString("base64");
}

// Fake sidecar: two heads per page, embeddings point one of two ways.
const fakeFetch = (async (url: string, init: RequestInit) => {
  if (String(url).endsWith("/heads")) {
    const mask = await maskPng();
    return new Response(JSON.stringify({ width: 64, height: 64, heads: [{ box: [10, 10, 30, 30], score: 0.9, maskPng: mask }, { box: [34, 10, 54, 30], score: 0.8, maskPng: mask }] }));
  }
  if (String(url).endsWith("/embed")) return new Response(JSON.stringify({ embeddings: [[1, 0.1, 0], [0.05, 1, 0]] }));
  if (String(url).endsWith("/fit")) return new Response(JSON.stringify({ projection: [[1, 0], [0, 1], [0, 0]] }));
  throw new Error(`unexpected ${url} ${init?.method}`);
}) as unknown as typeof fetch;

describe("cast server", () => {
  it("imports, detects, tags, suggests and tunes", async () => {
    const db = await openMemoryDb();
    const root = await mkdtemp(join(tmpdir(), "cast-"));
    const png = await page();
    const story = await createStory(db, { name: "Test story", pages: [1, 2, 3].map((n) => ({ number: n, data: png })), root });
    const r = await detectStory(db, settings, story.id, { root, fetchImpl: fakeFetch });
    expect(r).toEqual({ pages: 3, heads: 6 });

    const hero = await addCast(db, story.id, { name: "Hero Boy" });
    const dad = await addCast(db, story.id, { name: "Dad" });
    expect(hero.tag).toBe("heroboy");
    await expect(addCast(db, story.id, { name: "Dad" })).rejects.toThrow(/already used/);

    let d = (await getStory(db, story.id))!;
    expect(d.heads).toHaveLength(6);
    const leftHeads = d.heads.filter((h) => h.box[0] === 10).map((h) => h.id);
    const rightHeads = d.heads.filter((h) => h.box[0] === 34).map((h) => h.id);
    await assignHeads(db, [leftHeads[0]!], { castId: hero.id });
    await assignHeads(db, [rightHeads[0]!], { castId: dad.id });

    expect(await suggestStory(db, settings, story.id)).toEqual({ suggested: 4, unassigned: 0 });
    d = (await getStory(db, story.id))!;
    for (const h of d.heads.filter((x) => !x.castId)) expect(h.suggestedCastId).toBe(h.box[0] === 10 ? hero.id : dad.id);

    // confirming clears the suggestion; ignoring marks background
    await assignHeads(db, [leftHeads[1]!], { castId: hero.id });
    await assignHeads(db, [rightHeads[1]!], { ignored: true });
    d = (await getStory(db, story.id))!;
    expect(d.heads.find((h) => h.id === leftHeads[1])).toMatchObject({ castId: hero.id, suggestedCastId: null });
    expect(d.heads.find((h) => h.id === rightHeads[1])!.ignored).toBe(true);
    // the story list carries the progress the story bar shows
    expect((await listStories(db)).find((s) => s.id === story.id)).toMatchObject({ detected: true, pages: 3, heads: 6, tagged: 3, ignored: 1 });

    await expect(tuneStory(db, MaskingSchema.parse({}), story.id, fakeFetch)).rejects.toThrow(/more heads/);
    expect(await tuneStory(db, settings, story.id, fakeFetch)).toEqual({ tunedOn: 3, characters: 2, negatives: 1 });
    expect((await getStory(db, story.id))!.story.tuned).toBe(true);

    // detection must not wipe the author's tags
    await expect(detectStory(db, settings, story.id, { root, fetchImpl: fakeFetch })).rejects.toThrow(/already tagged/);

    // removing a character unassigns its heads
    await removeCast(db, hero.id);
    d = (await getStory(db, story.id))!;
    expect(d.heads.filter((h) => h.castId === hero.id)).toHaveLength(0);
  });

  it("groups ages under a character, keeps notes and picks the age sheet", async () => {
    const db = await openMemoryDb();
    const root = await mkdtemp(join(tmpdir(), "cast-"));
    const png = await page();
    const story = await createStory(db, { name: "Ages", pages: [1, 2].map((n) => ({ number: n, data: png })), root });
    await detectStory(db, settings, story.id, { root, fetchImpl: fakeFetch });
    const saleh = await addCast(db, story.id, { name: "Saleh" });
    let d = (await getStory(db, story.id, settings))!;
    const [a, b, c] = d.heads.map((h) => h.id);
    await assignHeads(db, [a!], { castId: saleh.id });

    // the first age takes over heads already tagged to the character
    const at12 = await addCast(db, story.id, { name: "Saleh at 12", parentId: saleh.id, ageYears: 12, notes: "short hair, red shirt" });
    expect(at12.tag).toBe("saleh12");
    d = (await getStory(db, story.id, settings))!;
    expect(d.heads.find((h) => h.id === a)!.castId).toBe(at12.id);

    // a character with ages cannot take heads directly
    await expect(assignHeads(db, [b!], { castId: saleh.id })).rejects.toThrow(/Pick which age/);
    const at16 = await addCast(db, story.id, { name: "Saleh at 16", parentId: saleh.id, ageYears: 16 });
    await assignHeads(db, [b!], { castId: at16.id, note: "taller, first appearance with a beard" });
    await assignHeads(db, [c!], { note: "  maybe not Saleh?  " });
    d = (await getStory(db, story.id, settings))!;
    expect(d.cast.find((x) => x.id === at12.id)).toMatchObject({ parentId: saleh.id, ageYears: 12, ageStage: "child", notes: "short hair, red shirt" });
    expect(d.cast.find((x) => x.id === at16.id)!.ageStage).toBe("teen");
    expect(d.cast.find((x) => x.id === saleh.id)!.ageStage).toBeNull();
    expect(d.heads.find((h) => h.id === b)).toMatchObject({ castId: at16.id, note: "taller, first appearance with a beard" });
    expect(d.heads.find((h) => h.id === c)!.note).toBe("maybe not Saleh?");

    await expect(addCast(db, story.id, { name: "x", parentId: at12.id })).rejects.toThrow(/under a character/);
    await expect(addCast(db, story.id, { name: "Saleh at 12 again", parentId: saleh.id, ageYears: 12 })).rejects.toThrow(/already used/);
    await expect(addCast(db, story.id, { name: "Bad", parentId: saleh.id, ageYears: 4.5 })).rejects.toThrow(/whole number/);

    // removing the character removes its ages and unassigns their heads
    await removeCast(db, saleh.id);
    d = (await getStory(db, story.id, settings))!;
    expect(d.cast).toHaveLength(0);
    expect(d.heads.every((h) => h.castId === null)).toBe(true);
    expect(d.heads.find((h) => h.id === b)!.note).toBe("taller, first appearance with a beard"); // comments survive
  });

  it("rejects non PNG pages", async () => {
    const db = await openMemoryDb();
    const jpg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).jpeg().toBuffer();
    await expect(createStory(db, { name: "x", pages: [{ number: 1, data: jpg }], root: await mkdtemp(join(tmpdir(), "cast-")) })).rejects.toThrow(/lossless PNG/);
  });
});
