import { NextResponse } from "next/server";
import { storyCtx } from "@/server/story-http";
import { history } from "@/stories/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The story's history, newest first. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return NextResponse.json({ events: await history((await storyCtx()).db, (await params).id) });
}
