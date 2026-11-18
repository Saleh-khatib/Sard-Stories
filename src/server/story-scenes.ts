import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import type { Db } from "../db/client";
import { castMembers, headDetections, instances, scenes, stories, storyPages } from "../db/schema";
import { stageForAge } from "../pipeline/cast";
import type { M1Settings } from "../settings/schema";
import { ValidationError, createScene, saveInstance } from "./scenes";

/**
 * Story pages become scenes. A page opens as a scene the first time it is tagged; its original is copied byte for
 * byte (PNG, lossless). The heads the author tagged in Cast come along as character instances, with the masks the
 * masking service already found, so nothing is masked twice.
 */

const urlOf = (p: string) => `/api/files/${p.split("\\").join("/")}`;

/** Every page of a story with its scene (if opened) and how much of it is tagged. */
export async function storyScenes(db: Db, storyId: string) {
  const [story] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) throw new ValidationError("Story not found", 404);
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(storyPages.number);
  const pageIds = pages.map((p) => p.id);
  const linked = pageIds.length ? await db.select().from(scenes).where(inArray(scenes.storyPageId, pageIds)) : [];
  const insts = linked.length ? await db.select().from(instances).where(inArray(instances.sceneId, linked.map((s) => s.id))) : [];
  const tagged = await db.select({ pageId: headDetections.pageId }).from(headDetections).where(and(eq(headDetections.storyId, storyId), isNotNull(headDetections.castId), eq(headDetections.ignored, false)));
  return pages.map((p) => {
    const scene = linked.find((s) => s.storyPageId === p.id) ?? null;
    const mine = scene ? insts.filter((i) => i.sceneId === scene.id) : [];
    return {
      pageId: p.id, number: p.number, width: p.width, height: p.height, url: urlOf(p.imagePath),
      sceneId: scene?.id ?? null,
      characters: mine.filter((i) => i.kind !== "fixed_person").length,
      fixedPeople: mine.filter((i) => i.kind === "fixed_person").length,
      /** Heads tagged to a character in Cast: the page needs edit masks for them. */
      taggedHeads: tagged.filter((t) => t.pageId === p.id).length,
    };
  });
}

export type Skipped = { name: string; reason: string };

/** Add the page's tagged Cast heads as character instances. Safe to run again: a head already there is skipped. */
export async function importCastHeads(db: Db, settings: M1Settings, sceneId: string, root?: string): Promise<{ added: number; skipped: Skipped[] }> {
  const [scene] = await db.select().from(scenes).where(eq(scenes.id, sceneId)).limit(1);
  if (!scene) throw new ValidationError("Scene not found", 404);
  if (!scene.storyPageId) throw new ValidationError("This scene is not a story page, so there are no Cast heads to bring in", 400);
  const [page] = await db.select().from(storyPages).where(eq(storyPages.id, scene.storyPageId)).limit(1);
  if (!page) throw new ValidationError("Story page not found", 404);
  const cast = await db.select().from(castMembers).where(eq(castMembers.storyId, page.storyId));
  const heads = (await db.select().from(headDetections).where(and(eq(headDetections.pageId, page.id), isNotNull(headDetections.castId), eq(headDetections.ignored, false))))
    .sort((a, b) => a.box[0] - b.box[0]);
  const stage = { childMaxYears: settings.masking.castChildMaxYears, teenMaxYears: settings.masking.castTeenMaxYears };

  let added = 0;
  const skipped: Skipped[] = [];
  for (const h of heads) {
    const member = cast.find((c) => c.id === h.castId);
    if (!member) continue;
    const person = (member.parentId && cast.find((c) => c.id === member.parentId)) || member;
    try {
      await saveInstance(db, settings, sceneId, { kind: "character", slotKey: person.tag, ageStage: stageForAge(member.ageYears, stage) ?? "child", view: "front", castId: member.id }, await readFile(h.maskPath), root);
      added++;
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
      // A mask that touches one already on the page is usually this same head, brought in before.
      skipped.push({ name: member.name, reason: /overlaps/.test(e.message) ? "already on the page, or touching another mask" : e.message });
    }
  }
  return { added, skipped };
}

/** Open a story page as a scene: the existing one, or a new one with its Cast heads brought in. */
export async function openStoryPage(db: Db, settings: M1Settings, pageId: string, root?: string) {
  const [page] = await db.select().from(storyPages).where(eq(storyPages.id, pageId)).limit(1);
  if (!page) throw new ValidationError("Story page not found", 404);
  const [existing] = await db.select().from(scenes).where(eq(scenes.storyPageId, pageId)).limit(1);
  if (existing) return { sceneId: existing.id, created: false, added: 0, skipped: [] as Skipped[] };
  const [story] = await db.select().from(stories).where(eq(stories.id, page.storyId)).limit(1);
  const scene = await createScene(db, { name: `${story?.name ?? "Story"} · page ${page.number}`, data: await readFile(page.imagePath), root, storyPageId: page.id });
  const r = await importCastHeads(db, settings, scene.id, root);
  return { sceneId: scene.id, created: true, ...r };
}
