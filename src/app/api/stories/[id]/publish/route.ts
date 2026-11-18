import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { publish } from "@/stories/versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Publish the working copy as the next version: { note? }. 422 with the problems when it is not ready. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = (await req.json().catch(() => ({}))) as { note?: string };
    return NextResponse.json(await publish(await storyCtx(), (await params).id, body.note));
  } catch (e) {
    return storyError(e);
  }
}
