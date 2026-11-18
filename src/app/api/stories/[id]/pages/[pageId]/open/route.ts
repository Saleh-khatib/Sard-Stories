import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { loadSettings } from "@/settings/load";
import { apiError } from "@/server/http";
import { openStoryPage } from "@/server/story-scenes";
import { touchStory } from "@/server/story-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Open a story page as a scene (created the first time, with its Cast heads brought in). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string; pageId: string }> }) {
  try {
    const db = await getDb();
    const { id, pageId } = await params;
    const r = await openStoryPage(db, await loadSettings(db), pageId);
    if (r.created) await touchStory(id);
    return NextResponse.json(r);
  } catch (e) {
    return apiError(e);
  }
}
