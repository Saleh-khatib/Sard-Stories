import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { apiError } from "@/server/http";
import { removeCast, updateCast } from "@/server/cast";
import { touchStory } from "@/server/story-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; castId: string }> }) {
  try {
    const { id, castId } = await params;
    await updateCast(await getDb(), castId, (await req.json()) as { name?: string; tag?: string; notes?: string | null; ageYears?: number | null; role?: "main" | "secondary" | null });
    await touchStory(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string; castId: string }> }) {
  try {
    const { id, castId } = await params;
    await removeCast(await getDb(), castId);
    await touchStory(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
