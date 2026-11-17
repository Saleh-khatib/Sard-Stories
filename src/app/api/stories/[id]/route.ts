import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { apiError } from "@/server/http";
import { loadSettings } from "@/settings/load";
import { getStory } from "@/server/cast";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = await getDb();
    const detail = await getStory(db, id, (await loadSettings(db)).masking);
    return detail ? NextResponse.json(detail) : NextResponse.json({ error: "Story not found" }, { status: 404 });
  } catch (e) {
    return apiError(e);
  }
}
