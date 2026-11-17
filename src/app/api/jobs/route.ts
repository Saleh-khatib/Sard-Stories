import { NextResponse } from "next/server";
import { listJobs } from "@/server/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A story's recent jobs, newest first, so a reloaded page can pick up a job that is still running. */
export async function GET(req: Request) {
  const storyId = new URL(req.url).searchParams.get("storyId");
  if (!storyId) return NextResponse.json({ error: "storyId is required" }, { status: 400 });
  return NextResponse.json({ jobs: listJobs(storyId) });
}
