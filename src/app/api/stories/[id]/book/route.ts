import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { setPageSize } from "@/stories/content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The book's page size: { widthMm, heightMm }. Every page's layout (single or spread) is detected again. */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = (await req.json()) as { widthMm?: unknown; heightMm?: unknown };
    await setPageSize(await storyCtx(), (await params).id, { widthMm: Number(body.widthMm), heightMm: Number(body.heightMm) });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storyError(e);
  }
}
