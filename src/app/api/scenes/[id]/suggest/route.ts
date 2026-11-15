import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { scenes } from "@/db/schema";
import { makeClient } from "@/pipeline/genai";
import { suggestOutline } from "@/pipeline/suggest";
import { loadSettings } from "@/settings/load";
import { apiError } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 120;

const Body = z.object({ x: z.number(), y: z.number() });

/** Click-to-mask: returns a head outline for the character under the click. The browser rasterises and refines it. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = Body.safeParse(await req.json());
    if (!body.success) return NextResponse.json({ error: "Click position missing" }, { status: 400 });
    const db = await getDb();
    const [scene] = await db.select().from(scenes).where(eq(scenes.id, id)).limit(1);
    if (!scene) return NextResponse.json({ error: "Scene not found" }, { status: 404 });
    const settings = await loadSettings(db);
    const outline = await suggestOutline(makeClient(settings), settings, await readFile(scene.originalPath), body.data);
    return NextResponse.json(outline);
  } catch (e) {
    return apiError(e);
  }
}
