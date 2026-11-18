import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { archive, unarchive } from "@/stories/versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Archive the story (hidden from new orders). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await archive(await storyCtx(), (await params).id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storyError(e);
  }
}

/** Unarchive: back to published if it has a live version, otherwise to draft. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await unarchive(await storyCtx(), (await params).id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storyError(e);
  }
}
