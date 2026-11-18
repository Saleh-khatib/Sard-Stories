import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { getVersion } from "@/stories/versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One published version's snapshot (pages, characters, zones, settings). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  try {
    const { id, n } = await params;
    const v = await getVersion((await storyCtx()).db, id, Number(n));
    return NextResponse.json({ version: Number(n), createdAt: v.createdAt, snapshot: v.snapshot });
  } catch (e) {
    return storyError(e);
  }
}
