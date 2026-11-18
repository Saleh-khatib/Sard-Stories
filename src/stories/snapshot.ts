import { and, eq, inArray, isNull } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { Db } from "../db/client";
import { AGE_STAGES, INSTANCE_KINDS, VIEWS, castMembers, headDetections, instances, scenes, stories, storyPages } from "../db/schema";
import { binaryBBox, readMaskBinary } from "../pipeline/maskops";

/**
 * A story version as data: settings, pages, characters and zones (the masked areas the app may change).
 * Asset paths are relative to the version folder, so a snapshot plus its folder is the whole version.
 */

export const StorySettingsSchema = z.object({
  artStyle: z.string().default(""),
  ageMin: z.number().int().min(0).nullable().default(null),
  ageMax: z.number().int().min(0).nullable().default(null),
  language: z.string().default(""),
  readingDirection: z.enum(["ltr", "rtl"]).default("ltr"),
  accentColor: z.string().default(""),
  tags: z.array(z.string()).default([]),
});
export type StorySettings = z.infer<typeof StorySettingsSchema>;

export const VisibleFeaturesSchema = z.object({ face: z.boolean(), hair: z.boolean(), neck: z.boolean(), ears: z.boolean() });
export const DEFAULT_FEATURES = { face: true, hair: true, neck: true, ears: true } as const;

const RectSchema = z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int(), h: z.number().int() });

export const SnapshotSchema = z.object({
  schema: z.literal(1),
  name: z.string(),
  settings: StorySettingsSchema,
  pages: z.array(z.object({
    id: z.string(), number: z.number().int(), image: z.string(), width: z.number().int(), height: z.number().int(),
    /** Nothing to swap on this page (a text page): it needs no zones. */
    noCharacters: z.boolean(),
  })),
  characters: z.array(z.object({
    id: z.string(), parentId: z.string().nullable(), role: z.enum(["main", "secondary"]).nullable(),
    name: z.string(), tag: z.string(), ageYears: z.number().int().nullable(), notes: z.string().nullable(),
  })),
  zones: z.array(z.object({
    id: z.string(), pageId: z.string(), characterId: z.string().nullable(),
    kind: z.enum(INSTANCE_KINDS), slotKey: z.string(), ageStage: z.enum(AGE_STAGES), view: z.enum(VIEWS),
    rect: RectSchema, grid: z.string(), mask: z.string(),
    anchor: z.string().nullable(), visibleFeatures: VisibleFeaturesSchema,
    originalWords: z.string().nullable(), newWordsTemplate: z.string().nullable(),
  })),
  /** Story text boxes, added with the wizard's text step. */
  texts: z.array(z.object({ id: z.string(), pageId: z.string(), style: z.string(), text: z.string() })).default([]),
});
export type Snapshot = z.infer<typeof SnapshotSchema>;

/** The 10 by 10 grid cells a rectangle covers, columns A to J and rows 1 to 10: "C3:E5", or "C3" for one cell. */
export function gridOf(r: { x: number; y: number; w: number; h: number }, width: number, height: number): string {
  const col = (x: number) => "ABCDEFGHIJ"[Math.min(9, Math.max(0, Math.floor((x / width) * 10)))]!;
  const row = (y: number) => Math.min(10, Math.max(1, Math.floor((y / height) * 10) + 1));
  const a = `${col(r.x)}${row(r.y)}`, b = `${col(r.x + Math.max(0, r.w - 1))}${row(r.y + Math.max(0, r.h - 1))}`;
  return a === b ? a : `${a}:${b}`;
}

export const pageAsset = (n: number) => `assets/pages/p${String(n).padStart(3, "0")}.png`;
export const maskAsset = (zoneId: string) => `assets/masks/${zoneId}.png`;

/** The working copy of a story as a snapshot, with where each asset file is now (absolute or project-relative paths). */
export async function buildWorkingSnapshot(db: Db, storyId: string, maskThreshold: number): Promise<{ snapshot: Snapshot; files: Record<string, string> }> {
  const [story] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) throw new Error(`Story ${storyId} not found`);
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(storyPages.number);
  const cast = await db.select().from(castMembers).where(eq(castMembers.storyId, storyId)).orderBy(castMembers.sortOrder);
  const pageIds = pages.map((p) => p.id);
  const working = pageIds.length ? await db.select().from(scenes).where(and(inArray(scenes.storyPageId, pageIds), isNull(scenes.storyVersionId))) : [];
  const zones = working.length ? await db.select().from(instances).where(inArray(instances.sceneId, working.map((s) => s.id))).orderBy(instances.sortOrder) : [];
  const heads = story.detectedAt ? await db.select({ pageId: headDetections.pageId, ignored: headDetections.ignored }).from(headDetections).where(eq(headDetections.storyId, storyId)) : [];

  const files: Record<string, string> = {};
  const snapshot: Snapshot = {
    schema: 1,
    name: story.name,
    settings: StorySettingsSchema.parse(story.settings ?? {}),
    pages: pages.map((p) => {
      files[pageAsset(p.number)] = p.imagePath;
      const scene = working.find((s) => s.storyPageId === p.id);
      const hasZones = !!scene && zones.some((z) => z.sceneId === scene.id);
      // A detected page with no heads to swap needs no zones, the same as one the author marked.
      const noHeads = !!story.detectedAt && !heads.some((h) => h.pageId === p.id && !h.ignored);
      return { id: p.id, number: p.number, image: pageAsset(p.number), width: p.width, height: p.height, noCharacters: p.noCharacters || (noHeads && !hasZones) };
    }),
    characters: cast.map((c) => ({ id: c.id, parentId: c.parentId, role: c.role ?? null, name: c.name, tag: c.tag, ageYears: c.ageYears, notes: c.notes })),
    zones: [],
    texts: [],
  };
  for (const z of zones) {
    const scene = working.find((s) => s.id === z.sceneId)!;
    const page = pages.find((p) => p.id === scene.storyPageId)!;
    const m = await readMaskBinary(await readFile(z.maskPath), maskThreshold);
    const b = binaryBBox(m.bin, m.width, m.height) ?? { left: 0, top: 0, width: 0, height: 0 };
    const rect = { x: b.left, y: b.top, w: b.width, h: b.height };
    files[maskAsset(z.id)] = z.maskPath;
    snapshot.zones.push({
      id: z.id, pageId: page.id, characterId: z.castId, kind: z.kind, slotKey: z.slotKey, ageStage: z.ageStage, view: z.view,
      rect, grid: gridOf(rect, page.width, page.height), mask: maskAsset(z.id),
      anchor: z.anchor, visibleFeatures: z.visibleFeatures ?? { ...DEFAULT_FEATURES },
      originalWords: z.originalWords, newWordsTemplate: z.newWordsTemplate,
    });
  }
  return { snapshot: SnapshotSchema.parse(snapshot), files };
}
