import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { loadSettings } from "@/settings/load";
import { apiError } from "@/server/http";
import { openStoryPage } from "@/server/story-scenes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Open a story page as a scene (created the first time, with its Cast heads brought in). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string; pageId: string }> }) {
  try {
    const db = await getDb();
    return NextResponse.json(await openStoryPage(db, await loadSettings(db), (await params).pageId));
  } catch (e) {
    return apiError(e);
  }
}
