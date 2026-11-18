import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { restore } from "@/stories/versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Bring back a published version as a new draft: { version }. Unpublished work is kept as an autosave first. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = (await req.json().catch(() => ({}))) as { version?: number };
    if (!Number.isInteger(body.version)) return NextResponse.json({ error: "Which version? Send { version }." }, { status: 400 });
    return NextResponse.json(await restore(await storyCtx(), (await params).id, body.version!));
  } catch (e) {
    return storyError(e);
  }
}
