import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { loadSettings } from "@/settings/load";
import { apiError } from "@/server/http";
import { importCastHeads } from "@/server/story-scenes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Bring in heads tagged in Cast since the page was opened. Heads already on the page are skipped. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = await getDb();
    return NextResponse.json(await importCastHeads(db, await loadSettings(db), (await params).id));
  } catch (e) {
    return apiError(e);
  }
}
