import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { publishCheck } from "@/stories/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Can the story be published, and which pages are not mapped yet. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await storyCtx();
    return NextResponse.json(await publishCheck(ctx.db, (await params).id, ctx.settings.stories.shapeTolerance));
  } catch (e) {
    return storyError(e);
  }
}
