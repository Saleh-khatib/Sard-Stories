import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { loadSettings } from "@/settings/load";
import { apiError } from "@/server/http";
import { resetTuning, suggestStory, tuneStory } from "@/server/cast";
import { startJob } from "@/server/jobs";
import { touchStory } from "@/server/story-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

/** Tune matching on the author's tags. ?background=1 also re-matches the untagged heads, as a job to poll at /api/jobs/<id>. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = await getDb();
    await touchStory(id);
    const settings = (await loadSettings(db)).masking;
    if (new URL(req.url).searchParams.get("background") === "1") {
      const job = startJob("tune", id, async (progress) => {
        progress(0, 2, "Learning from your tags");
        const tuned = await tuneStory(db, settings, id);
        progress(1, 2, "Matching the untagged heads");
        const matched = await suggestStory(db, settings, id);
        progress(2, 2);
        return { ...tuned, ...matched };
      });
      return NextResponse.json({ job }, { status: 202 });
    }
    return NextResponse.json(await tuneStory(db, settings, id));
  } catch (e) {
    return apiError(e);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await resetTuning(await getDb(), id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
