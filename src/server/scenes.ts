import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import sharp from "sharp";
import type { Db } from "../db/client";
import { instances, orderScenes, sceneRenders, scenes, type AgeStage, type InstanceKind, type View, type VisibleFeatures, AGE_STAGES, INSTANCE_KINDS, VIEWS } from "../db/schema";
import { cropInstance, type CropBox } from "../pipeline/crop";
import { binaryBBox, readMaskBinary } from "../pipeline/maskops";
import { chooseOutputSize } from "../pipeline/size";
import { STORAGE_ROOT } from "../orders/service";
import type { M1Settings, OutputSize } from "../settings/schema";
import { cloneFile } from "../storage/files";

export class ValidationError extends Error {
  constructor(message: string, public status = 422) {
    super(message);
  }
}

export const scenesRoot = (root = STORAGE_ROOT) => join(root, "scenes");
const MAX_PIXELS = 120_000_000;

/** URL the app can load a stored file from, or null when the file is outside the served folders. */
export function fileUrl(path: string): string | null {
  const p = path.split(sep).join("/");
  return ["storage/scenes/", "test-data/m2/", "test-data/scenes/", "test-data/masks/"].some((r) => p.startsWith(r)) ? `/api/files/${p}` : null;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "scene";

/** Originals must stay lossless, so only PNG is accepted and its bytes are stored unchanged. */
export async function createScene(db: Db, a: { name: string; data: Buffer; root?: string; storyPageId?: string; from?: string }): Promise<typeof scenes.$inferSelect> {
  const name = a.name.trim();
  if (!name) throw new ValidationError("Give the scene a name", 400);
  let meta;
  try {
    meta = await sharp(a.data).metadata();
  } catch {
    throw new ValidationError("That file is not a readable image", 400);
  }
  if (meta.format !== "png") throw new ValidationError("Scenes must be lossless PNG files (no JPEG or WebP). Export the original illustration as PNG.", 400);
  if (!meta.width || !meta.height) throw new ValidationError("Could not read the image size", 400);
  if (meta.width * meta.height > MAX_PIXELS) throw new ValidationError("That image is larger than 120 megapixels", 400);
  const id = `${slug(name)}-${randomBytes(3).toString("hex")}`;
  const dir = join(scenesRoot(a.root), id);
  await mkdir(join(dir, "masks"), { recursive: true });
  const originalPath = join(dir, "original.png");
  // `from`: the file `data` was read from (a story page). Cloned, so the scene's copy takes no extra space.
  if (a.from) await cloneFile(a.from, originalPath);
  else await writeFile(originalPath, a.data);
  const [row] = await db.insert(scenes).values({ id, name, originalPath, width: meta.width, height: meta.height, createdAt: new Date().toISOString(), storyPageId: a.storyPageId ?? null }).returning();
  return row as typeof scenes.$inferSelect;
}

export async function listScenes(db: Db) {
  const rows = (await db.select().from(scenes).orderBy(scenes.createdAt)).filter((s) => !s.storyVersionId);
  const insts = await db.select().from(instances);
  return rows.map((s) => ({ id: s.id, name: s.name, width: s.width, height: s.height, url: fileUrl(s.originalPath), storyPageId: s.storyPageId, instances: insts.filter((i) => i.sceneId === s.id && i.kind !== "fixed_person").length, fixedPeople: insts.filter((i) => i.sceneId === s.id && i.kind === "fixed_person").length }));
}

export async function getSceneDetail(db: Db, id: string, settings: M1Settings) {
  const [scene] = await db.select().from(scenes).where(eq(scenes.id, id)).limit(1);
  if (!scene) return null;
  const rows = await db.select().from(instances).where(eq(instances.sceneId, id)).orderBy(instances.sortOrder);
  const original = await readFile(scene.originalPath);
  const list = [];
  for (const r of rows) {
    list.push({ ...r, maskUrl: fileUrl(r.maskPath), preview: r.kind === "fixed_person" ? null : await previewFor(original, await readFile(r.maskPath), settings).catch(() => null) });
  }
  return { scene: { id: scene.id, name: scene.name, width: scene.width, height: scene.height, url: fileUrl(scene.originalPath), storyPageId: scene.storyPageId }, instances: list };
}

export interface CropPreview {
  box: CropBox;
  cropWidth: number;
  cropHeight: number;
  outputSize: OutputSize;
}

async function previewFor(original: Buffer, mask: Buffer, settings: M1Settings): Promise<CropPreview> {
  const box = await cropInstance(original, mask, { paddingPct: settings.masking.cropPaddingPct, maskThreshold: settings.masking.maskThreshold });
  return { box, cropWidth: box.width, cropHeight: box.height, outputSize: chooseOutputSize(box.width, box.height, settings.generation) };
}

export interface InstanceInput {
  id?: string;
  kind: InstanceKind;
  slotKey?: string;
  ageStage?: AgeStage;
  view?: View;
  originalWords?: string;
  newWordsTemplate?: string;
  castId?: string | null;
  anchor?: string | null;
  visibleFeatures?: VisibleFeatures | null;
}

/** Saves one instance and its mask. The mask is made strictly black and white and must fit the scene and touch no other mask. */
export async function saveInstance(db: Db, settings: M1Settings, sceneId: string, input: InstanceInput, maskPng: Buffer, root?: string) {
  const [scene] = await db.select().from(scenes).where(eq(scenes.id, sceneId)).limit(1);
  if (!scene) throw new ValidationError("Scene not found", 404);
  if (!INSTANCE_KINDS.includes(input.kind)) throw new ValidationError("Choose what kind of instance this is", 400);
  const ageStage = input.ageStage ?? "child", view = input.view ?? "front";
  if (!AGE_STAGES.includes(ageStage)) throw new ValidationError("Unknown age stage", 400);
  if (!VIEWS.includes(view)) throw new ValidationError("Unknown view", 400);
  if (input.kind === "art_text" && (!input.originalWords?.trim() || !input.newWordsTemplate?.trim())) {
    throw new ValidationError("Art text needs the words that are drawn now and the new words (for example {HERO} 7)", 400);
  }

  const m = await readMaskBinary(maskPng, settings.masking.maskThreshold);
  if (m.width !== scene.width || m.height !== scene.height) throw new ValidationError(`The mask is ${m.width}×${m.height} but the scene is ${scene.width}×${scene.height}`, 400);
  const bbox = binaryBBox(m.bin, m.width, m.height);
  if (!bbox) throw new ValidationError("The mask is empty. Paint or click the area first.", 400);

  const id = input.id ?? `inst-${randomBytes(4).toString("hex")}`;
  const others = (await db.select().from(instances).where(eq(instances.sceneId, sceneId))).filter((o) => o.id !== id);
  for (const o of others) {
    const ob = (await readMaskBinary(await readFile(o.maskPath), settings.masking.maskThreshold)).bin;
    let n = 0;
    for (let i = 0; i < ob.length; i++) if (ob[i] && m.bin[i]) n++;
    if (n > 0) {
      const what = o.kind === "fixed_person" || input.kind === "fixed_person" ? "a fixed person" : "another instance";
      throw new ValidationError(`This mask overlaps ${what} ("${o.id}") by ${n} pixels. Masks must not touch.`);
    }
  }

  const out = Buffer.alloc(m.bin.length);
  for (let i = 0; i < out.length; i++) if (m.bin[i]) out[i] = 255;
  const clean = await sharp(out, { raw: { width: m.width, height: m.height, channels: 1 } }).toColourspace("b-w").png({ compressionLevel: 9 }).toBuffer();
  const maskPath = join(scenesRoot(root), sceneId, "masks", `${id}.png`);
  await mkdir(join(scenesRoot(root), sceneId, "masks"), { recursive: true });
  await writeFile(maskPath, clean);

  const [existing] = await db.select().from(instances).where(eq(instances.id, id)).limit(1);
  const row = { sceneId, kind: input.kind, slotKey: input.slotKey?.trim() || "hero", ageStage, view, maskPath, originalWords: input.kind === "art_text" ? input.originalWords?.trim() ?? null : null, newWordsTemplate: input.kind === "art_text" ? input.newWordsTemplate?.trim() ?? null : null, sortOrder: existing?.sortOrder ?? others.length,
    castId: input.castId !== undefined ? input.castId : existing?.castId ?? null, anchor: input.anchor !== undefined ? input.anchor?.trim() || null : existing?.anchor ?? null,
    visibleFeatures: input.visibleFeatures !== undefined ? input.visibleFeatures : existing?.visibleFeatures ?? null };
  await db.insert(instances).values({ id, ...row }).onConflictDoUpdate({ target: instances.id, set: row });

  const preview = input.kind === "fixed_person" ? null : await previewFor(await readFile(scene.originalPath), clean, settings);
  return { id, maskUrl: fileUrl(maskPath), preview, maskPixels: m.bin.reduce((a, b) => a + b, 0) };
}

export async function deleteInstance(db: Db, id: string): Promise<void> {
  const used = await db.select({ id: sceneRenders.id }).from(sceneRenders).where(eq(sceneRenders.instanceId, id)).limit(1);
  if (used.length) throw new ValidationError("This instance has render history, so it cannot be deleted. Edit it instead.", 409);
  await db.delete(instances).where(eq(instances.id, id));
}

export async function sceneInOrders(db: Db, sceneId: string): Promise<boolean> {
  return (await db.select().from(orderScenes).where(eq(orderScenes.sceneId, sceneId)).limit(1)).length > 0;
}
