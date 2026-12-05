import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import type { Db } from "../db/client";
import { castMembers, headDetections, instances, scenes, stories, storyPages } from "../db/schema";
import { stageForAge } from "../pipeline/cast";
import { readMaskBinary } from "../pipeline/maskops";
import { personaliseOf } from "../stories/characters";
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

/**
 * Add the page's tagged Cast heads as character instances. Safe to run again: a head already there is skipped.
 * Masks must not touch, and heads side by side (a cheek against a hat) often do once each mask is grown. So the heads
 * the child replaces come first and keep their whole mask; a later head gives up only the pixels already taken, and is
 * left out when less than `castClipKeepMin` of it remains (the same head found twice).
 */
export async function importCastHeads(db: Db, settings: M1Settings, sceneId: string, root?: string): Promise<{ added: number; skipped: Skipped[] }> {
  const [scene] = await db.select().from(scenes).where(eq(scenes.id, sceneId)).limit(1);
  if (!scene) throw new ValidationError("Scene not found", 404);
  if (!scene.storyPageId) throw new ValidationError("This scene is not a story page, so there are no Cast heads to bring in", 400);
  const [page] = await db.select().from(storyPages).where(eq(storyPages.id, scene.storyPageId)).limit(1);
  if (!page) throw new ValidationError("Story page not found", 404);
  const cast = await db.select().from(castMembers).where(eq(castMembers.storyId, page.storyId));
  const personOf = (castId: string | null) => { const m = cast.find((c) => c.id === castId); return m ? { member: m, person: (m.parentId && cast.find((c) => c.id === m.parentId)) || m } : null; };
  const rank = (castId: string | null) => { const p = personOf(castId)?.person; return p ? { required: 0, optional: 1, never: 2 }[personaliseOf(p.role, p.personalise)] : 3; };
  const heads = (await db.select().from(headDetections).where(and(eq(headDetections.pageId, page.id), isNotNull(headDetections.castId), eq(headDetections.ignored, false))))
    .sort((a, b) => rank(a.castId) - rank(b.castId) || a.box[0] - b.box[0]);
  const stage = { childMaxYears: settings.masking.castChildMaxYears, teenMaxYears: settings.masking.castTeenMaxYears };
  const threshold = settings.masking.maskThreshold;

  // Pixels already taken by the page's instances.
  let taken: Uint8Array | null = null;
  for (const o of await db.select().from(instances).where(eq(instances.sceneId, sceneId))) {
    const ob = (await readMaskBinary(await readFile(o.maskPath), threshold)).bin;
    taken ??= new Uint8Array(ob.length);
    for (let i = 0; i < ob.length; i++) if (ob[i]) taken[i] = 1;
  }

  let added = 0;
  const skipped: Skipped[] = [];
  for (const h of heads) {
    const who = personOf(h.castId);
    if (!who) continue;
    const { member, person } = who;
    const m = await readMaskBinary(await readFile(h.maskPath), threshold);
    taken ??= new Uint8Array(m.bin.length);
    let all = 0, kept = 0;
    const out = Buffer.alloc(m.bin.length);
    for (let i = 0; i < m.bin.length; i++) {
      if (!m.bin[i]) continue;
      all++;
      if (taken[i]) continue;
      out[i] = 255;
      kept++;
    }
    if (!all || kept / all < settings.masking.castClipKeepMin) { skipped.push({ name: member.name, reason: "already on the page (the same head found twice)" }); continue; }
    const png = await sharp(out, { raw: { width: m.width, height: m.height, channels: 1 } }).png({ compressionLevel: 9 }).toBuffer();
    try {
      await saveInstance(db, settings, sceneId, { kind: "character", slotKey: person.tag, ageStage: stageForAge(member.ageYears, stage) ?? "child", view: "front", castId: member.id }, png, root);
      for (let i = 0; i < out.length; i++) if (out[i]) taken[i] = 1;
      added++;
    } catch (e) {
      if (!(e instanceof ValidationError)) throw e;
      skipped.push({ name: member.name, reason: e.message });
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
  const scene = await createScene(db, { name: `${story?.name ?? "Story"} · page ${page.number}`, data: await readFile(page.imagePath), from: page.imagePath, root, storyPageId: page.id });
  const r = await importCastHeads(db, settings, scene.id, root);
  return { sceneId: scene.id, created: true, ...r };
}
