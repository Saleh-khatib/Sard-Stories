import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { apiError } from "@/server/http";
import { createStory, listStories } from "@/server/cast";
import { storyCtx } from "@/server/story-http";
import { createDraftStory } from "@/stories/versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ stories: await listStories(await getDb()) });
  } catch (e) {
    return apiError(e);
  }
}

/** Multipart: name + one PNG per page (page number is taken from the file name digits, else the order). */
export async function POST(req: Request) {
  try {
    if (req.headers.get("content-type")?.includes("application/json")) {
      const body = (await req.json()) as { name?: string };
      return NextResponse.json({ story: await createDraftStory(await storyCtx(), body.name ?? "") });
    }
    const form = await req.formData();
    const files = form.getAll("pages").filter((f): f is File => f instanceof File);
    const pages = await Promise.all(files.map(async (f, i) => ({ number: Number(/\d+/.exec(f.name)?.[0] ?? i + 1), data: Buffer.from(await f.arrayBuffer()) })));
    pages.sort((a, b) => a.number - b.number);
    return NextResponse.json({ story: await createStory(await getDb(), { name: String(form.get("name") ?? ""), pages }) });
  } catch (e) {
    return apiError(e);
  }
}
