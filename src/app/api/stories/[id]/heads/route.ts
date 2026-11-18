import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { apiError } from "@/server/http";
import { assignHeads } from "@/server/cast";
import { touchStory } from "@/server/story-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Body: { headIds: string[], castId?: string | null, ignored?: boolean, note?: string | null } */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const b = (await req.json()) as { headIds?: string[]; castId?: string | null; ignored?: boolean; note?: string | null };
    await assignHeads(await getDb(), b.headIds ?? [], { castId: b.castId, ignored: b.ignored, note: b.note });
    await touchStory((await params).id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
