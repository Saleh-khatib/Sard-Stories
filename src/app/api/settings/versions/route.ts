import { NextResponse } from "next/server";
import { listVersions } from "@/settings/load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The newest settings versions and what each one changed. */
export async function GET() {
  return NextResponse.json({ versions: await listVersions() });
}
