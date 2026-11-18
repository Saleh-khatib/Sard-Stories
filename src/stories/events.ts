import { desc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { storyEvents } from "../db/schema";

/**
 * The story history: one row per action, never edited or deleted. The Library's activity feed is the same log
 * across every story, so there is one source for both.
 */

export const STORY_ACTIONS = [
  "created", "draft_started", "step_saved", "published", "restored", "archived", "unarchived", "duplicated", "deleted",
] as const;
export type StoryAction = (typeof STORY_ACTIONS)[number];

/** Until logins arrive (M5) every action is the operator's. */
export const DEFAULT_ACTOR = "operator";

export type StoryEvent = typeof storyEvents.$inferSelect;

export async function appendEvent(db: Db, e: { storyId: string; storyName: string; action: StoryAction; summary: string; version?: number | null; data?: Record<string, unknown>; actor?: string; at?: string }): Promise<void> {
  await db.insert(storyEvents).values({
    storyId: e.storyId, storyName: e.storyName, action: e.action, summary: e.summary,
    version: e.version ?? null, data: e.data ?? null, actor: e.actor ?? DEFAULT_ACTOR, at: e.at ?? new Date().toISOString(),
  });
}

/** One story's history, newest first. */
export function history(db: Db, storyId: string, limit = 200): Promise<StoryEvent[]> {
  return db.select().from(storyEvents).where(eq(storyEvents.storyId, storyId)).orderBy(desc(storyEvents.id)).limit(limit);
}

/** Every story's actions, newest first, for the Library feed. */
export function activity(db: Db, limit = 30): Promise<StoryEvent[]> {
  return db.select().from(storyEvents).orderBy(desc(storyEvents.id)).limit(limit);
}
