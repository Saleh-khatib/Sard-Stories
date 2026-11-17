import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { apiError } from "@/server/http";
import { addCast } from "@/server/cast";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = (await req.json()) as { name?: string; tag?: string; parentId?: string | null; ageYears?: number | null; notes?: string | null };
    return NextResponse.json({ cast: await addCast(await getDb(), id, { name: body.name ?? "", tag: body.tag, parentId: body.parentId, ageYears: body.ageYears, notes: body.notes }) });
  } catch (e) {
    return apiError(e);
  }
}
