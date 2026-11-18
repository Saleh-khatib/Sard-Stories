import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "../db/client";
import { scenes, storyPages } from "../db/schema";
import { loadSettings } from "../settings/load";
import { PublishBlocked, touchDraft, type Ctx } from "../stories/versions";
import { apiError } from "./http";

/** What every story route needs: the database and the active settings. */
export async function storyCtx(): Promise<Ctx> {
  const db = await getDb();
  return { db, settings: await loadSettings(db) };
}

/** An edit to a story's working copy: the first one after a publish starts the next draft. */
export async function touchStory(storyId: string): Promise<void> {
  await touchDraft(await getDb(), storyId);
}

/** The same, for an edit to a story page's scene (masks drawn in Scenes). Scenes added on their own are not stories. */
export async function touchScene(sceneId: string): Promise<void> {
  const db = await getDb();
  const [scene] = await db.select().from(scenes).where(eq(scenes.id, sceneId)).limit(1);
  if (!scene?.storyPageId) return;
  const [page] = await db.select().from(storyPages).where(eq(storyPages.id, scene.storyPageId)).limit(1);
  if (page) await touchDraft(db, page.storyId);
}

/** Like apiError, plus the list of problems when a publish is blocked. */
export function storyError(e: unknown): NextResponse {
  if (e instanceof PublishBlocked) return NextResponse.json({ error: e.message, problems: e.problems }, { status: 422 });
  return apiError(e);
}
