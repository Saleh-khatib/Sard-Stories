import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { loadSettings } from "@/settings/load";
import { apiError } from "@/server/http";
import { suggestStory } from "@/server/cast";
import { touchStory } from "@/server/story-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = await getDb();
    const r = await suggestStory(db, (await loadSettings(db)).masking, id);
    await touchStory(id);
    return NextResponse.json(r);
  } catch (e) {
    return apiError(e);
  }
}
