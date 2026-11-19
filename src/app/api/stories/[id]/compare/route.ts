import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { compareVersions, parseSideRef } from "@/stories/compare-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What changed between two versions: ?a=1&b=2, or b=working for the draft in progress. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const url = new URL(req.url);
    return NextResponse.json(await compareVersions(await storyCtx(), id, parseSideRef(url.searchParams.get("a")), parseSideRef(url.searchParams.get("b"))));
  } catch (e) {
    return storyError(e);
  }
}
