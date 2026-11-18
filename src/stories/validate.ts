import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { castMembers, headDetections, instances, scenes, stories, storyPages, storyTexts } from "../db/schema";
import { tokenProblems } from "./tokens";

/**
 * Can this story be published? Every page must be mapped, and the story needs a main character.
 * A page is mapped when every character on it has a zone:
 *  - detected stories: no head is left untagged (or ignored) in Cast, and every tagged head has a zone;
 *  - otherwise: the page has at least one zone, or the author marked it as having no characters.
 */

export type Problem = { code: "no-name" | "no-pages" | "no-main" | "unmapped" | "unlinked-zone" | "bad-token"; message: string; page?: number };
export type PageMapping = { pageId: string; number: number; mapped: boolean; zones: number; reason: string | null };
export type PublishCheck = { ok: boolean; problems: Problem[]; warnings: string[]; pages: PageMapping[] };

export async function publishCheck(db: Db, storyId: string): Promise<PublishCheck> {
  const [story] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) throw new Error(`Story ${storyId} not found`);
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(storyPages.number);
  const cast = await db.select().from(castMembers).where(eq(castMembers.storyId, storyId));
  const working = pages.length ? await db.select().from(scenes).where(and(inArray(scenes.storyPageId, pages.map((p) => p.id)), isNull(scenes.storyVersionId))) : [];
  const zones = working.length ? await db.select().from(instances).where(inArray(instances.sceneId, working.map((s) => s.id))) : [];
  const heads = story.detectedAt ? await db.select().from(headDetections).where(eq(headDetections.storyId, storyId)) : [];

  const problems: Problem[] = [];
  const warnings: string[] = [];
  if (!story.name.trim()) problems.push({ code: "no-name", message: "Give the story a name." });
  if (!pages.length) problems.push({ code: "no-pages", message: "Add the page images." });
  if (!cast.some((c) => !c.parentId && c.role === "main")) problems.push({ code: "no-main", message: "Choose the main character: the child each order is made for." });
  if (!story.detectedAt && pages.length) warnings.push("Heads were never detected, so mapping relies on the zones drawn by hand.");

  const tags = new Set(cast.map((c) => c.tag));
  const mapping: PageMapping[] = pages.map((p) => {
    const scene = working.find((s) => s.storyPageId === p.id);
    const mine = scene ? zones.filter((z) => z.sceneId === scene.id) : [];
    const charZones = mine.filter((z) => z.kind === "character").length;
    for (const z of mine) {
      if (z.kind === "character" && !z.castId && !tags.has(z.slotKey)) problems.push({ code: "unlinked-zone", page: p.number, message: `Page ${p.number}: a zone is not linked to a character.` });
    }
    let reason: string | null = null;
    if (story.detectedAt) {
      const onPage = heads.filter((h) => h.pageId === p.id && !h.ignored);
      const untagged = onPage.filter((h) => !h.castId).length;
      const tagged = onPage.length - untagged;
      if (untagged) reason = `${untagged} ${untagged === 1 ? "head is" : "heads are"} not tagged in Cast`;
      else if (charZones < tagged) reason = `${tagged - charZones} tagged ${tagged - charZones === 1 ? "head has" : "heads have"} no zone yet`;
    } else if (!p.noCharacters && mine.length === 0) {
      reason = "No zones yet: map the characters, or mark the page as having none";
    }
    if (reason) problems.push({ code: "unmapped", page: p.number, message: `Page ${p.number}: ${reason}.` });
    return { pageId: p.id, number: p.number, mapped: !reason, zones: mine.length, reason };
  });
  // Story text: every token must name a character of this story.
  const texts = await db.select().from(storyTexts).where(eq(storyTexts.storyId, storyId));
  const slotTags = cast.filter((c) => !c.parentId).map((c) => c.tag);
  for (const t of texts) {
    const n = pages.find((p) => p.id === t.pageId)?.number;
    for (const pr of [...tokenProblems(t.text, slotTags), ...tokenProblems(t.textAr ?? "", slotTags)]) problems.push({ code: "bad-token", page: n, message: `Page ${n} text: ${pr.message}.` });
  }
  if (pages.length && !texts.length) warnings.push("The story has no text yet.");
  return { ok: problems.length === 0, problems, warnings, pages: mapping };
}
