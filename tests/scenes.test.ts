import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/db/client";
import { orders, sceneRenders } from "../src/db/schema";
import { suggestOutline } from "../src/pipeline/suggest";
import { M1SettingsSchema } from "../src/settings/schema";
import { ValidationError, createScene, deleteInstance, fileUrl, getSceneDetail, saveInstance } from "../src/server/scenes";
import { fakeClient } from "./fake";
import { ellipseMask, gradientScene } from "./helpers";

const W = 800, H = 600;
const settings = { ...M1SettingsSchema.parse({}), version: 1 };

async function setup() {
  const db = await openMemoryDb();
  const root = await mkdtemp(join(tmpdir(), "scenes-"));
  const png = await gradientScene(W, H);
  const scene = await createScene(db, { name: "Park scene!", data: png, root });
  return { db, root, png, scene };
}

const reject = async (p: Promise<unknown>, re: RegExp) => {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(ValidationError);
  expect((e as Error).message).toMatch(re);
};

describe("scenes", () => {
  it("stores a PNG byte for byte and refuses lossy formats", async () => {
    const { db, root, png, scene } = await setup();
    expect(scene.id).toMatch(/^park-scene-[0-9a-f]{6}$/);
    expect((await readFile(scene.originalPath)).equals(png)).toBe(true);
    const jpg = await sharp(png).jpeg().toBuffer();
    await reject(createScene(db, { name: "x", data: jpg, root }), /lossless PNG/);
    await reject(createScene(db, { name: "x", data: Buffer.from("not an image"), root }), /not a readable image/);
    await reject(createScene(db, { name: "  ", data: png, root }), /name/);
  });

  it("saves a strictly black-and-white mask, even from a soft-edged one, and reports the crop", async () => {
    const { db, root, scene } = await setup();
    const soft = await sharp(await ellipseMask(W, H, 300, 200, 70, 90)).blur(4).png().toBuffer();
    const r = await saveInstance(db, settings, scene.id, { kind: "character", view: "side", ageStage: "teen" }, soft, root);
    const saved = await sharp(await readFile(join(root, "scenes", scene.id, "masks", `${r.id}.png`))).raw().toBuffer({ resolveWithObject: true });
    expect([...new Set(saved.data)].sort((a, b) => a - b)).toEqual([0, 255]);
    expect(r.maskPixels).toBeGreaterThan(15000);
    expect(r.preview?.box.ratio).toMatch(/^\d+:\d+$/);
    expect(["1K", "2K", "4K"]).toContain(r.preview?.outputSize);
    const detail = await getSceneDetail(db, scene.id, settings);
    expect(detail?.instances).toHaveLength(1);
    expect(detail?.instances[0]?.ageStage).toBe("teen");
    expect(detail?.instances[0]?.maskUrl).toBeNull();
  });

  it("validates size, emptiness and art text details", async () => {
    const { db, root, scene } = await setup();
    await reject(saveInstance(db, settings, scene.id, { kind: "character" }, await ellipseMask(400, 300, 100, 100, 30, 30), root), /scene is 800×600/);
    await reject(saveInstance(db, settings, scene.id, { kind: "character" }, await ellipseMask(W, H, 0, 0, 0, 0), root), /empty/);
    await reject(saveInstance(db, settings, scene.id, { kind: "art_text" }, await ellipseMask(W, H, 300, 200, 40, 40), root), /Art text needs/);
    const ok = await saveInstance(db, settings, scene.id, { kind: "art_text", originalWords: "ALI 7", newWordsTemplate: "{HERO} 7" }, await ellipseMask(W, H, 300, 200, 40, 40), root);
    expect(ok.id).toMatch(/^inst-/);
  });

  it("refuses masks that touch each other or a fixed person, but lets an instance be re-saved over itself", async () => {
    const { db, root, scene } = await setup();
    const a = await saveInstance(db, settings, scene.id, { kind: "character" }, await ellipseMask(W, H, 200, 200, 60, 70), root);
    await reject(saveInstance(db, settings, scene.id, { kind: "character" }, await ellipseMask(W, H, 230, 200, 60, 70), root), /another instance/);
    const fixed = await saveInstance(db, settings, scene.id, { kind: "fixed_person" }, await ellipseMask(W, H, 600, 200, 60, 70), root);
    expect(fixed.preview).toBeNull();
    await reject(saveInstance(db, settings, scene.id, { kind: "character" }, await ellipseMask(W, H, 580, 200, 60, 70), root), /fixed person/);
    const again = await saveInstance(db, settings, scene.id, { id: a.id, kind: "character", view: "back" }, await ellipseMask(W, H, 210, 205, 70, 80), root);
    expect(again.id).toBe(a.id);
    expect((await getSceneDetail(db, scene.id, settings))?.instances).toHaveLength(2);
  });

  it("keeps instances that have render history", async () => {
    const { db, root, scene } = await setup();
    const a = await saveInstance(db, settings, scene.id, { kind: "character" }, await ellipseMask(W, H, 200, 200, 60, 70), root);
    const b = await saveInstance(db, settings, scene.id, { kind: "character" }, await ellipseMask(W, H, 500, 200, 60, 70), root);
    await db.insert(orders).values({ id: "o", name: "o", settingsVersion: 1, createdAt: "now" });
    await db.insert(sceneRenders).values({ orderId: "o", instanceId: a.id, version: 1, candidate: 1, status: "ok", inputs: {}, promptVersion: "1:x", settingsVersion: 1, createdAt: "now" });
    await reject(deleteInstance(db, a.id), /render history/);
    await deleteInstance(db, b.id);
    expect((await getSceneDetail(db, scene.id, settings))?.instances.map((i) => i.id)).toEqual([a.id]);
  });

  it("serves only the folders the app is allowed to show", () => {
    expect(fileUrl("storage/scenes/a/original.png")).toBe("/api/files/storage/scenes/a/original.png");
    expect(fileUrl("test-data/child/photo.jpg")).toBeNull();
    expect(fileUrl("storage/orders/o/sheets/child.png")).toBeNull();
  });
});

describe("click-to-mask outline", () => {
  it("returns a normalised outline, tells whether it contains the click, and puts the click in the prompt", async () => {
    const { png } = await setup();
    const { client, calls } = await fakeClient();
    const r = await suggestOutline(client, settings, png, { x: 400, y: 240 });
    expect(r.points).toHaveLength(4);
    expect(r.points.every((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)).toBe(true);
    expect(r.containsClick).toBe(true);
    expect(calls.find((c) => c.kind === "outline")?.prompt).toContain("x=500, y=400");
    const miss = await suggestOutline(client, settings, png, { x: 40, y: 30 });
    expect(miss.containsClick).toBe(false);
  });

  it("rejects an unusable answer", async () => {
    const { png } = await setup();
    const { client } = await fakeClient({ outline: [{ x: 1, y: 1 }] });
    await expect(suggestOutline(client, settings, png, { x: 10, y: 10 })).rejects.toThrow(/usable outline/);
  });
});
