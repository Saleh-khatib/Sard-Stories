import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { apiError } from "@/server/http";
import { loadSettings } from "@/settings/load";
import { getStory } from "@/server/cast";
import { storyCtx, storyError } from "@/server/story-http";
import { deleteDraftStory, saveStep, updateStory } from "@/stories/versions";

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

/** Rename, change settings, or record the wizard step to resume at: { name?, settings?, step?, stepLabel? }. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = (await req.json()) as { name?: string; settings?: unknown; step?: string; stepLabel?: string };
    const ctx = await storyCtx();
    await updateStory(ctx, id, { name: body.name, settings: body.settings });
    if (body.step) await saveStep(ctx, id, body.step, body.stepLabel);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storyError(e);
  }
}

/** Delete a story that was never published and has no orders. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await deleteDraftStory(await storyCtx(), (await params).id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storyError(e);
  }
}
