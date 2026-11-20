import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { anyRunning } from "@/server/jobs";
import { loadSettings } from "@/settings/load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Is the local masking sidecar running? Never throws. While it detects or tunes it answers its health check
 * slowly, so a running detect or tune job counts as "running" instead of a timed-out check reading as "off".
 */
export async function GET() {
  try {
    if (anyRunning(["detect", "tune"])) return NextResponse.json({ ok: true, busy: true });
    const url = (await loadSettings(await getDb())).masking.sidecarUrl;
    const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
    return NextResponse.json({ ok: r.ok, url });
  } catch {
    return NextResponse.json({ ok: false });
  }
}
