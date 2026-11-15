import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { loadSettings } from "@/settings/load";
import { apiError } from "@/server/http";
import { getSceneDetail } from "@/server/scenes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = await getDb();
    const detail = await getSceneDetail(db, id, await loadSettings(db));
    return detail ? NextResponse.json(detail) : NextResponse.json({ error: "Scene not found" }, { status: 404 });
  } catch (e) {
    return apiError(e);
  }
}
