import { NextResponse } from "next/server";
import { storyCtx } from "@/server/story-http";
import { activity } from "@/stories/events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What happened across every story, newest first: ?limit=30 */
export async function GET(req: Request) {
  const limit = Math.min(200, Math.max(1, Number(new URL(req.url).searchParams.get("limit")) || 30));
  return NextResponse.json({ events: await activity((await storyCtx()).db, limit) });
}
