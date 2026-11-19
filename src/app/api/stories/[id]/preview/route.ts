import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { stories } from "@/db/schema";
import { storyCtx, storyError } from "@/server/story-http";
import { previewPages } from "@/stories/library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Pages to flip through: ?version=<n> for a published version, ?version=working for the working copy, default the live version (or the working copy before the first publish). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { db, settings } = await storyCtx();
    const v = new URL(req.url).searchParams.get("version");
    let version: number | null = null;
    if (v && v !== "working") version = Number(v);
    else if (!v) version = (await db.select({ v: stories.currentVersion }).from(stories).where(eq(stories.id, id)).limit(1))[0]?.v ?? null;
    return NextResponse.json({ ...(await previewPages(db, id, version)), styles: settings.text.styles });
  } catch (e) {
    return storyError(e);
  }
}
