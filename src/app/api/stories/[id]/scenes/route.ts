import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { apiError } from "@/server/http";
import { storyScenes } from "@/server/story-scenes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every page of the story with its scene, if opened, and how much of it is tagged. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    return NextResponse.json({ pages: await storyScenes(await getDb(), (await params).id) });
  } catch (e) {
    return apiError(e);
  }
}
