import { NextResponse } from "next/server";
import { restoreVersion } from "@/settings/load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Save an old version's values as a new active version. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const version = Number((await params).id);
  if (!Number.isInteger(version)) return NextResponse.json({ error: "Version must be a number" }, { status: 400 });
  try {
    return NextResponse.json({ settings: await restoreVersion(version) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 404 });
  }
}
