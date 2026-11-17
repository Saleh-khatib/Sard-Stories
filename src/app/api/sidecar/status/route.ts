import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { loadSettings } from "@/settings/load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Is the local masking sidecar running? Never throws. */
export async function GET() {
  try {
    const url = (await loadSettings(await getDb())).masking.sidecarUrl;
    const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
    return NextResponse.json({ ok: r.ok, url });
  } catch {
    return NextResponse.json({ ok: false });
  }
}
