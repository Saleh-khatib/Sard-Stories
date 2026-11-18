import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { draftView } from "@/stories/library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The working copy as the Create Story wizard shows it: settings, pages, characters and text. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    return NextResponse.json(await draftView((await storyCtx()).db, (await params).id));
  } catch (e) {
    return storyError(e);
  }
}
