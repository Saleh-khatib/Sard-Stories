import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { listVersions } from "@/stories/versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Published versions, newest first. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    return NextResponse.json({ versions: await listVersions((await storyCtx()).db, (await params).id) });
  } catch (e) {
    return storyError(e);
  }
}
