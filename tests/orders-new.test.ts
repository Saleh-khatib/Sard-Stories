import { readFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/db/client";
import { orderBook } from "../src/orders/book";
import { childProfiles, orderScenes, orders, storyPages } from "../src/db/schema";
import { createStoryOrder, listOrders, orderForm } from "../src/orders/story-orders";
import { orderEstimate } from "../src/pipeline/estimate";
import { checkPhoto } from "../src/pipeline/photo-check";
import { M1SettingsSchema } from "../src/settings/schema";
import { addCast, createStory, updateCast } from "../src/server/cast";
import { saveInstance } from "../src/server/scenes";
import { openStoryPage } from "../src/server/story-scenes";
import { publish, updateStory, type Ctx } from "../src/stories/versions";

const settings = { ...M1SettingsSchema.parse({}), version: 1 };
const W = 100, H = 80;
const png = (shade: string) => sharp({ create: { width: W, height: H, channels: 3, background: shade } }).png().toBuffer();
async function mask(x0: number, y0: number, w: number, h: number) {
  const m = Buffer.alloc(W * H);
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) m[y * W + x] = 255;
  return sharp(m, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
}

/** A synthetic "photo": stripes are sharp, the same stripes blurred are not. Never a real child's photo. */
async function photo(size: number, blur = 0) {
  const raw = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.fill(((x >> 3) + (y >> 3)) % 2 ? 230 : 30, (y * size + x) * 3, (y * size + x) * 3 + 3);
  const img = sharp(raw, { raw: { width: size, height: size, channels: 3 } });
  return (blur ? img.blur(blur) : img).jpeg({ quality: 95 }).toBuffer();
}

/** A published two-page story: Hero (main) on page 1, Pal (optional) on pages 1 and 2, Mum (never) on page 2. */
async function published() {
  const db = await openMemoryDb();
  const root = await mkdtemp(join(tmpdir(), "orders-"));
  const ctx: Ctx = { db, settings, root };
  const s = await createStory(db, { name: "Snow Day", pages: [{ number: 1, data: await png("#cc8844") }, { number: 2, data: await png("#4488cc") }], root });
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, s.id)).orderBy(storyPages.number);
  const hero = await addCast(db, s.id, { name: "Hero", role: "main" });
  const pal = await addCast(db, s.id, { name: "Pal", role: "secondary" });
  const mum = await addCast(db, s.id, { name: "Mum", role: "secondary" });
  await updateCast(db, hero.id, { gender: "girl", nameMaxLength: 8 });
  await updateCast(db, pal.id, { gender: "boy", allowedGenders: ["boy"] });
  await updateCast(db, mum.id, { gender: "girl", personalise: "never" });
  const zone = async (page: number, c: { id: string; tag: string }, at: [number, number, number, number]) => {
    const opened = await openStoryPage(db, settings, pages[page]!.id, root);
    await saveInstance(db, settings, opened.sceneId, { kind: "character", slotKey: c.tag, castId: c.id, anchor: c.tag }, await mask(...at), root);
  };
  await zone(0, hero, [5, 5, 20, 20]);
  await zone(0, pal, [60, 5, 20, 20]);
  await zone(1, pal, [5, 40, 20, 20]);
  await zone(1, mum, [60, 40, 20, 20]);
  await updateStory(ctx, s.id, { settings: { artStyle: "Cartoon", ageMin: 3, ageMax: 6, language: "English", tags: ["Winter"] } });
  await publish(ctx, s.id);
  return { db, root, ctx, storyId: s.id };
}

describe("photo check", () => {
  it("passes a big sharp photo with one face, and warns about small, blurry, faceless or crowded ones", async () => {
    const st = settings.orders;
    const one = async () => 1;
    expect(await checkPhoto(await photo(800), st, one)).toMatchObject({ width: 800, height: 800, faces: 1, warnings: [] });
    expect((await checkPhoto(await photo(300), st, one)).warnings).toEqual([`The photo is small (300 × 300 px); a side of at least 600 px keeps the likeness.`]);
    const blurry = await checkPhoto(await photo(800, 4), st, one);
    expect(blurry.sharpness).toBeLessThan(st.photoSharpnessMin);
    expect(blurry.warnings).toEqual(["The photo looks blurry; a sharper one gives a better likeness."]);
    expect((await checkPhoto(await photo(800), st, async () => 0)).warnings).toEqual(["No face was found. Use a photo where the child faces the camera."]);
    expect((await checkPhoto(await photo(800), st, async () => 2)).warnings).toEqual(["2 faces were found. Use a photo of the child alone."]);
    expect((await checkPhoto(await photo(800), st, async () => { throw new Error("off"); })).warnings).toEqual(["The face could not be checked: the local masking service is not running."]);
    expect((await checkPhoto(await photo(800), { ...st, photoFaceCheck: false }, one)).faces).toBeNull();
    await expect(checkPhoto(Buffer.from("not a photo"), st)).rejects.toThrow("The photo could not be read. Use a JPEG or PNG.");
  });
});

describe("order estimate", () => {
  it("counts a sheet per age stage and the candidates per zone at their size, plus the retry allowance", () => {
    const st = {
      prices: { edit: { inputPerM: 2, outputImagePerM: 100, outputTextPerM: 0 }, judge: { inputPerM: 1, outputImagePerM: 0, outputTextPerM: 0 } },
      estimate: { inputTokensPerCall: 1000, outputTokens1K: 1000, outputTokens2K: 1000, outputTokens4K: 2000, experimentExtraPct: 0 },
      models: { sceneEdit: "edit", characterSheet: "edit", visionJudge: "judge", featureCard: "judge" }, candidates: 2, sheetSize: "1K" as const, retryPct: 50,
    };
    // Image call: 1000 × 2 + 1000 × 100 = 0.102 $ (1K), 4K: 0.202 $. Text call: 0.001 $.
    const e = orderEstimate([{ zones: [{ size: "1K" }, { size: "4K" }], ageStages: 1 }], st);
    expect(e.zones).toBe(2);
    expect(e.usd).toBeCloseTo((0.001 + 0.102 + 2 * (0.102 + 0.001) + 2 * (0.202 + 0.001)) * 1.5, 6);
    expect(orderEstimate([{ zones: [{ size: "1K" }], ageStages: 1 }], { ...st, models: { ...st.models, sceneEdit: "nope" } }).unpriced).toEqual(["nope"]);
  });
});

describe("new orders", () => {
  it("shows the live version's characters with their zones, and makes a draft order with a profile and photo per child", async () => {
    const { db, ctx, storyId, root } = await published();
    const form = await orderForm(ctx, storyId);
    expect(form.version).toBe(1);
    expect(form.slots.map((s) => [s.tag, s.personalise, s.zones.length, s.ageStages])).toEqual([["hero", "required", 1, 1], ["pal", "optional", 2, 1], ["mum", "never", 1, 1]]);

    const sharpPhoto = await photo(800);
    const base = { storyId, customer: { name: "  Layla  ", phone: "", notes: "Gift wrap" } };
    await expect(createStoryOrder(ctx, { ...base, people: [] })).rejects.toThrow("Hero is in every order: enter the child's name, gender and photo");
    await expect(createStoryOrder(ctx, { ...base, people: [{ tag: "hero", name: "Christopher", gender: "boy", photo: { data: sharpPhoto, fileName: "a.jpg" } }] })).rejects.toThrow("Hero: the name can have at most 8 letters in this story");
    await expect(createStoryOrder(ctx, { ...base, people: [{ tag: "hero", name: "Omar", gender: "boy" }] })).rejects.toThrow("Add a photo for Hero");
    await expect(createStoryOrder(ctx, { ...base, people: [{ tag: "hero", name: "Omar", gender: "boy", photo: { data: sharpPhoto, fileName: "a.jpg" } }, { tag: "pal", name: "Lina", gender: "girl", photo: { data: sharpPhoto, fileName: "b.jpg" } }] }))
      .rejects.toThrow("Pal: choose boy, the only gender this story allows");
    await expect(createStoryOrder(ctx, { ...base, customer: { name: " " }, people: [] })).rejects.toThrow("Enter the customer's name");

    // Pal kept as drawn: only the page with Hero's zone runs.
    const made = await createStoryOrder(ctx, { ...base, people: [{ tag: "hero", name: "Omar", gender: "boy", photo: { data: sharpPhoto, fileName: "omar.JPG" } }, { tag: "pal", keep: true }] }, async () => 1);
    expect(made.checks.hero!.warnings).toEqual([]);
    expect(made.estimateUsd).toBeGreaterThan(0);
    const [o] = await db.select().from(orders).where(eq(orders.id, made.id));
    expect(o).toMatchObject({ status: "draft", storyId, storyVersion: 1, customerName: "Layla", customerPhone: null, customerNotes: "Gift wrap", name: "Omar · Snow Day" });
    expect((await db.select().from(orderScenes).where(eq(orderScenes.orderId, made.id))).map((x) => x.sceneId)).toEqual([`${storyId}-v1-p1`]);
    const kids = await db.select().from(childProfiles).where(eq(childProfiles.orderId, made.id));
    expect(kids.map((k) => [k.slotKey, k.name, k.gender])).toEqual([["hero", "Omar", "boy"]]);
    expect(kids[0]!.photoPath).toBe(join(root, "orders", made.id, "photos", "hero.jpg"));
    expect(Buffer.compare(await readFile(kids[0]!.photoPath), sharpPhoto)).toBe(0); // stored as uploaded

    // Pal personalised too: both pages run.
    const both = await createStoryOrder(ctx, { ...base, people: [{ tag: "hero", name: "Omar", gender: "boy", photo: { data: sharpPhoto, fileName: "o.png" } }, { tag: "pal", name: "Sami", gender: "boy", photo: { data: await photo(300), fileName: "s.jpg" } }] });
    expect(both.checks.pal!.warnings[0]).toMatch(/small/);
    expect((await db.select().from(orderScenes).where(eq(orderScenes.orderId, both.id))).map((x) => x.sceneId).sort()).toEqual([`${storyId}-v1-p1`, `${storyId}-v1-p2`]);
    expect(both.estimateUsd).toBeGreaterThan(made.estimateUsd);

    const list = await listOrders(ctx);
    expect(list.map((r) => [r.storyName, r.customer, r.children.map((c) => c.name)])).toEqual(expect.arrayContaining([["Snow Day", "Layla", ["Omar"]], ["Snow Day", "Layla", ["Omar", "Sami"]]]));

    // A full name is kept for the places the story shows it; one that only repeats the name is not.
    const full = await createStoryOrder(ctx, { ...base, people: [{ tag: "hero", name: "Kian", fullName: "  Kian   Madanat ", gender: "boy", photo: { data: sharpPhoto, fileName: "k.jpg" } }, { tag: "pal", keep: true }] }, async () => 1);
    expect((await db.select().from(childProfiles).where(eq(childProfiles.orderId, full.id)))[0]!.fullName).toBe("Kian Madanat");
    expect((await orderBook(db, full.id)).slots.hero).toMatchObject({ name: "Kian", fullName: "Kian Madanat" });
    expect(kids[0]!.fullName).toBeNull();
    const same = await createStoryOrder(ctx, { ...base, people: [{ tag: "hero", name: "Kian", fullName: "Kian", gender: "boy", photo: { data: sharpPhoto, fileName: "k.jpg" } }, { tag: "pal", keep: true }] }, async () => 1);
    expect((await db.select().from(childProfiles).where(eq(childProfiles.orderId, same.id)))[0]!.fullName).toBeNull();
  });
});
