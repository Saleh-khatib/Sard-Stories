import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { loadSettings } from "@/settings/load";
import { apiError } from "@/server/http";
import { detectStory } from "@/server/cast";
import { startJob } from "@/server/jobs";
import { touchStory } from "@/server/story-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

/** Detect every head in the story. ?background=1 answers at once with a job to poll at /api/jobs/<id>. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const db = await getDb();
    await touchStory(id);
    const settings = (await loadSettings(db)).masking;
    if (new URL(req.url).searchParams.get("background") === "1") {
      const job = startJob("detect", id, (progress) => {
        progress(0, 0, "Starting the masking service");
        return detectStory(db, settings, id, { onPage: (done, total) => progress(done, total, `Page ${done} of ${total}`) });
      });
      return NextResponse.json({ job }, { status: 202 });
    }
    return NextResponse.json(await detectStory(db, settings, id));
  } catch (e) {
    return apiError(e);
  }
}
