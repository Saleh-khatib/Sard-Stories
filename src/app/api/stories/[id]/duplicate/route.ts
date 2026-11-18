import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { duplicate } from "@/stories/versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A new draft story copied from this one: { name? }. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = (await req.json().catch(() => ({}))) as { name?: string };
    return NextResponse.json({ story: await duplicate(await storyCtx(), (await params).id, body.name) });
  } catch (e) {
    return storyError(e);
  }
}
