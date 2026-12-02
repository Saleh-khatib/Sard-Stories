import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/db/client";
import { childProfiles, orders, sceneRenders, sceneResults, storyPages } from "../src/db/schema";
import { approveSheets, ensureSheets, markSceneError, orderCost, resetSheets, runSceneForOrder, startSheets } from "../src/orders/service";
import { orderView } from "../src/orders/view";
import { orderBook } from "../src/orders/book";
import { createStoryOrder } from "../src/orders/story-orders";
import { readMaskBinary } from "../src/pipeline/maskops";
import { addCast, createStory, updateCast } from "../src/server/cast";
import { saveInstance } from "../src/server/scenes";
import { openStoryPage } from "../src/server/story-scenes";
import { publish, updateStory, type Ctx } from "../src/stories/versions";
import { fakeClient, testSettings } from "./fake";
import { ellipseMask, gradientScene } from "./helpers";

const W = 900, H = 600;
const settings = testSettings({ candidates: 1, maxAutoRetries: 0 });
const photo = () => sharp({ create: { width: 800, height: 800, channels: 3, background: "#aa8866" } }).jpeg().toBuffer();

/** A published story: on page 1 Hero (main) and Pal (optional) side by side; on page 2 only Mum (never personalised). */
async function story() {
  const db = await openMemoryDb();
  const root = await mkdtemp(join(tmpdir(), "orders-flow-"));
  const ctx: Ctx = { db, settings, root };
  const s = await createStory(db, { name: "Snow Day", pages: [{ number: 1, data: await gradientScene(W, H) }, { number: 2, data: await gradientScene(W, H) }], root });
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, s.id)).orderBy(storyPages.number);
  const hero = await addCast(db, s.id, { name: "Hero", role: "main" });
  const pal = await addCast(db, s.id, { name: "Pal", role: "secondary" });
  const mum = await addCast(db, s.id, { name: "Mum", role: "secondary" });
  await updateCast(db, hero.id, { gender: "girl" });
  await updateCast(db, pal.id, { gender: "boy" });
  await updateCast(db, mum.id, { gender: "girl", personalise: "never" });
  const zone = async (page: number, c: { id: string; tag: string }, cx: number) => {
    const opened = await openStoryPage(db, settings, pages[page]!.id, root);
    await saveInstance(db, settings, opened.sceneId, { kind: "character", slotKey: c.tag, castId: c.id, anchor: c.tag }, await ellipseMask(W, H, cx, 250, 70, 90), root);
  };
  await zone(0, hero, 200);
  await zone(0, pal, 650);
  await zone(1, mum, 450);
  await updateStory(ctx, s.id, { settings: { artStyle: "Cartoon", ageMin: 3, ageMax: 6, language: "English", tags: ["Winter"] } });
  await publish(ctx, s.id);
  return { db, root, ctx, storyId: s.id };
}

const page1 = (storyId: string) => `${storyId}-v1-p1`;

describe("order flow: sheets, gate 1 and generation per character", () => {
  it("makes versioned sheets, keeps replaced ones, and waits for approval", async () => {
    const { db, root, ctx, storyId } = await story();
    const { client, calls } = await fakeClient();
    const o = await createStoryOrder(ctx, { storyId, customer: { name: "Layla" }, people: [{ tag: "hero", name: "Omar", gender: "boy", photo: { data: await photo(), fileName: "o.jpg" } }, { tag: "pal", keep: true }] });

    await ensureSheets({ db, client, settings, orderId: o.id, root });
    let [p] = await db.select().from(childProfiles).where(eq(childProfiles.orderId, o.id));
    expect(p!.sheets.child).toMatchObject({ approved: false, version: 1, path: join(root, "orders", o.id, "sheets", "hero", "child-v1.png") });
    expect((await db.select().from(orders).where(eq(orders.id, o.id)))[0]!.status).toBe("approve");
    // The sheet is drawn in the story's own art style, not the general style note.
    const sheetPrompt = calls.find((c) => c.kind === "image")!.prompt;
    expect(sheetPrompt).toContain("Cartoon illustration, exactly like the reference pages");
    expect(sheetPrompt).not.toContain(settings.prompts.styleNotes);
    await expect(runSceneForOrder({ db, client, settings, orderId: o.id, sceneId: page1(storyId), root })).rejects.toThrow(/not approved/);
    const firstCost = await orderCost(db, o.id);

    // Regenerate with a corrected feature card: the card is used as given (not read again), v1 stays in the history.
    const card = { hairColor: "red", hairStyle: "curly", skinTone: "fair", eyes: "green", notableFeatures: ["freckles"] };
    await resetSheets(db, o.id, "hero", card);
    expect((await db.select().from(orders).where(eq(orders.id, o.id)))[0]!.status).toBe("sheets");
    await ensureSheets({ db, client, settings, orderId: o.id, tag: "hero", root });
    [p] = await db.select().from(childProfiles).where(eq(childProfiles.orderId, o.id));
    expect(p!.sheets.child?.version).toBe(2);
    expect(p!.featureCard).toEqual(card);
    expect(p!.sheetHistory.map((h) => [h.stage, h.version])).toEqual([["child", 1]]);
    expect(existsSync(p!.sheetHistory[0]!.path)).toBe(true);
    expect(calls.filter((c) => c.kind === "card")).toHaveLength(1);
    expect(await orderCost(db, o.id)).toBeGreaterThan(firstCost); // the replaced sheet's cost is still counted

    expect(await approveSheets(db, o.id, "hero")).toEqual({ allApproved: true });
    expect((await db.select().from(orders).where(eq(orders.id, o.id)))[0]!.status).toBe("running");
    await expect(resetSheets(db, o.id, "hero")).rejects.toThrow(/can no longer change/);
  });

  it("edits only the personalised characters, each with their own child, and never touches the others", async () => {
    const { db, root, ctx, storyId } = await story();
    const { client } = await fakeClient();
    const o = await createStoryOrder(ctx, { storyId, customer: { name: "Layla" }, people: [
      { tag: "hero", name: "Omar", gender: "boy", photo: { data: await photo(), fileName: "o.jpg" } },
      { tag: "pal", name: "Sami", gender: "boy", photo: { data: await photo(), fileName: "s.jpg" } },
    ] });
    await ensureSheets({ db, client, settings, orderId: o.id, root });
    await resetSheets(db, o.id, "pal", { hairColor: "ginger", hairStyle: "spiky", skinTone: "fair", eyes: "blue", notableFeatures: [] });
    await ensureSheets({ db, client, settings, orderId: o.id, tag: "pal", root });
    expect(await approveSheets(db, o.id, "hero")).toEqual({ allApproved: false });
    expect(await approveSheets(db, o.id, "pal")).toEqual({ allApproved: true });

    const out = await runSceneForOrder({ db, client, settings, orderId: o.id, sceneId: page1(storyId), root });
    expect(out.outsideUnionIdentical).toBe(true);
    const renders = await db.select().from(sceneRenders).where(eq(sceneRenders.orderId, o.id));
    const promptOf = (suffix: string) => renders.filter((r) => r.instanceId.includes(suffix)).map((r) => String((r.inputs as { prompt?: string }).prompt ?? ""));
    const ids = [...new Set(renders.map((r) => r.instanceId))];
    expect(ids).toHaveLength(2);
    const [heroId, palId] = [...ids].sort((a, b) => (a < b ? -1 : 1));
    // Each zone got its own child's feature card: only Pal's prompt has the corrected hair.
    const ginger = ids.filter((id) => promptOf(id).some((t) => t.includes("ginger")));
    expect(ginger).toHaveLength(1);
    expect(heroId).not.toBe(palId);

    // Only the pages with a personalised character were queued: page 2 (Mum, never) is not in the order.
    expect(await db.select().from(sceneResults).where(eq(sceneResults.orderId, o.id))).toHaveLength(1);

    // The book to flip through: page 1 is the order's picture, page 2 (not in the order) stays as drawn, names are the order's.
    const book = await orderBook(db, o.id);
    expect(book.pages.find((p) => p.number === 1)!.url).toContain(`/orders/${o.id}/scenes/`);
    expect(book.pages.find((p) => p.number === 2)!.url).not.toContain("/orders/");
    expect(book.slots.hero).toEqual({ name: "Omar", gender: "boy" });
    expect(book.slots.pal).toEqual({ name: "Sami", gender: "boy" });

    // A page the order hides is left out of its book, with its text.
    await db.update(orders).set({ hiddenPages: [2] }).where(eq(orders.id, o.id));
    const trimmed = await orderBook(db, o.id);
    expect(trimmed.pages.map((p) => p.number)).toEqual([1]);
    expect(trimmed.texts.every((t) => trimmed.pages.some((p) => p.id === t.pageId))).toBe(true);
    await db.update(orders).set({ hiddenPages: null }).where(eq(orders.id, o.id));

    // A result for a scene the order does not link (e.g. one from an older story version) is history: it does not set the status.
    const before = (await db.select().from(orders).where(eq(orders.id, o.id)))[0]!.status;
    await markSceneError(db, o.id, `${storyId}-v1-p2`, "not in this order");
    expect((await db.select().from(orders).where(eq(orders.id, o.id)))[0]!.status).toBe(before);
  });

  it("leaves a kept character's zone exactly as drawn", async () => {
    const { db, root, ctx, storyId } = await story();
    const { client } = await fakeClient();
    const o = await createStoryOrder(ctx, { storyId, customer: { name: "Layla" }, people: [{ tag: "hero", name: "Omar", gender: "boy", photo: { data: await photo(), fileName: "o.jpg" } }, { tag: "pal", keep: true }] });
    await ensureSheets({ db, client, settings, orderId: o.id, root, autoApprove: true });
    expect((await db.select().from(orders).where(eq(orders.id, o.id)))[0]!.status).toBe("running");
    await runSceneForOrder({ db, client, settings, orderId: o.id, sceneId: page1(storyId), root });

    const renders = await db.select().from(sceneRenders).where(eq(sceneRenders.orderId, o.id));
    expect(new Set(renders.map((r) => r.instanceId)).size).toBe(1);
    const [res] = await db.select().from(sceneResults).where(eq(sceneResults.orderId, o.id));
    // Pal's zone (the right ellipse) is byte-identical to the original.
    const before = await sharp(await gradientScene(W, H)).raw().toBuffer();
    const after = await sharp(await readFile(res!.path!)).raw().toBuffer();
    const pal = await readMaskBinary(await ellipseMask(W, H, 650, 250, 70, 90), 128);
    let changed = 0;
    for (let i = 0; i < pal.bin.length; i++) if (pal.bin[i]) for (let c = 0; c < 3; c++) if (before[i * 3 + c] !== after[i * 3 + c]) changed++;
    expect(changed).toBe(0);
    expect((await db.select().from(orders).where(eq(orders.id, o.id)))[0]!.status).toBe("done");
  });

  it("shows the order screen: sheets per child, pages with their zones, and refuses a second start", async () => {
    const { db, root, ctx, storyId } = await story();
    const { client } = await fakeClient();
    const o = await createStoryOrder(ctx, { storyId, customer: { name: "Layla" }, people: [{ tag: "hero", name: "Omar", gender: "boy", photo: { data: await photo(), fileName: "o.jpg" } }, { tag: "pal", keep: true }] });
    let v = await orderView(db, o.id);
    expect(v).toMatchObject({ status: "draft", story: { name: "Snow Day", version: 1 }, customer: { name: "Layla" }, lastError: null });
    expect(v.people.map((p) => [p.tag, p.name, p.sheets.length])).toEqual([["hero", "Omar", 0]]);
    expect(v.pages.map((p) => [p.number, p.state, p.zones.map((z) => [z.tag, z.state])])).toEqual([[1, "queued", [["hero", "queued"]]]]); // Pal is kept: not a zone of this order

    await startSheets(db, o.id);
    await expect(startSheets(db, o.id)).rejects.toThrow(/already started/);
    await ensureSheets({ db, client, settings, orderId: o.id, root });
    v = await orderView(db, o.id);
    expect(v.status).toBe("approve");
    expect(v.people[0]!.sheets).toEqual([expect.objectContaining({ stage: "child", approved: false, version: 1, url: expect.stringContaining("/api/files/") })]);
    expect(v.people[0]!.featureCard).not.toBeNull();

    await approveSheets(db, o.id, "hero");
    await runSceneForOrder({ db, client, settings, orderId: o.id, sceneId: page1(storyId), root });
    v = await orderView(db, o.id);
    expect(v.status).toBe("done");
    expect(v.pages[0]).toMatchObject({ number: 1, state: "done", resultUrl: expect.stringContaining("/api/files/") });
    expect(v.pages[0]!.zones.map((z) => z.state)).toEqual(["passed"]);
    expect(v.actualCost).toBeGreaterThan(0);
  });
});
