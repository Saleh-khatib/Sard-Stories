import { NextResponse } from "next/server";
import { STORY_STATUSES, type StoryStatus } from "@/db/schema";
import { storyCtx, storyError } from "@/server/story-http";
import { libraryRows, libraryStats, needsAttention, queryLibrary, type LibrarySort } from "@/stories/library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The Library: ?status=&q=&artStyle=&age=&language=&sort=newest|lastEdited|mostOrdered */
export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const { db } = await storyCtx();
    const rows = await libraryRows(db);
    const status = q.get("status");
    const age = q.get("age");
    const sort = q.get("sort");
    const stories = queryLibrary(rows, {
      status: STORY_STATUSES.includes(status as StoryStatus) ? (status as StoryStatus) : undefined,
      search: q.get("q") ?? undefined, artStyle: q.get("artStyle") || undefined, language: q.get("language") || undefined,
      age: age && Number.isFinite(Number(age)) ? Number(age) : undefined,
      sort: sort === "newest" || sort === "mostOrdered" ? (sort as LibrarySort) : "lastEdited",
    });
    return NextResponse.json({ stories, stats: await libraryStats(db, rows), needsAttention: await needsAttention(db, rows) });
  } catch (e) {
    return storyError(e);
  }
}
