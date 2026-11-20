import { and, eq, inArray, isNull } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import type { Db } from "../db/client";
import { castMembers, headDetections, instances, scenes, stories, storyPages, storyTexts } from "../db/schema";
import { binaryBBox, readMaskBinary } from "../pipeline/maskops";

export * from "./schema";
import { DEFAULT_FEATURES, SnapshotSchema, StorySettingsSchema, gridOf, maskAsset, pageAsset, type Snapshot } from "./schema";

/** The working copy of a story as a snapshot, with where each asset file is now (absolute or project-relative paths). */
export async function buildWorkingSnapshot(db: Db, storyId: string, maskThreshold: number): Promise<{ snapshot: Snapshot; files: Record<string, string> }> {
  const [story] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) throw new Error(`Story ${storyId} not found`);
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(storyPages.number);
  const cast = await db.select().from(castMembers).where(eq(castMembers.storyId, storyId)).orderBy(castMembers.sortOrder);
  const pageIds = pages.map((p) => p.id);
  const working = pageIds.length ? await db.select().from(scenes).where(and(inArray(scenes.storyPageId, pageIds), isNull(scenes.storyVersionId))) : [];
  const zones = working.length ? await db.select().from(instances).where(inArray(instances.sceneId, working.map((s) => s.id))).orderBy(instances.sortOrder) : [];
  const texts = await db.select().from(storyTexts).where(eq(storyTexts.storyId, storyId));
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
      return { id: p.id, number: p.number, image: pageAsset(p.number), width: p.width, height: p.height, noCharacters: p.noCharacters || (noHeads && !hasZones), layout: p.layout };
    }),
    characters: cast.map((c) => ({ id: c.id, parentId: c.parentId, role: c.role ?? null, name: c.name, tag: c.tag, ageYears: c.ageYears, notes: c.notes, gender: c.gender ?? null, allowedGenders: c.allowedGenders, nameMaxLength: c.nameMaxLength, personalise: c.personalise ?? null })),
    zones: [],
    texts: texts
      .sort((a, b) => (pages.find((p) => p.id === a.pageId)?.number ?? 0) - (pages.find((p) => p.id === b.pageId)?.number ?? 0) || a.sortOrder - b.sortOrder)
      .map((t) => ({ id: t.id, pageId: t.pageId, style: t.style, text: t.text, textAr: t.textAr, plainNames: t.plainNames, box: t.box ?? null, look: t.look ?? null })),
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
