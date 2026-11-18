import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { AGE_STAGES, INSTANCE_KINDS, VIEWS } from "@/db/schema";
import { loadSettings } from "@/settings/load";
import { apiError } from "@/server/http";
import { deleteInstance, saveInstance } from "@/server/scenes";
import { touchScene } from "@/server/story-http";

export const runtime = "nodejs";

const Meta = z.object({
  id: z.string().regex(/^[\w-]+$/).optional(),
  kind: z.enum(INSTANCE_KINDS),
  slotKey: z.string().max(40).optional(),
  ageStage: z.enum(AGE_STAGES).optional(),
  view: z.enum(VIEWS).optional(),
  originalWords: z.string().max(200).optional(),
  newWordsTemplate: z.string().max(200).optional(),
  castId: z.string().regex(/^[\w-]+$/).nullable().optional(),
  anchor: z.string().max(300).nullable().optional(),
  visibleFeatures: z.object({ face: z.boolean(), hair: z.boolean(), neck: z.boolean(), ears: z.boolean() }).nullable().optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const form = await req.formData();
    const meta = Meta.safeParse(JSON.parse(String(form.get("meta") ?? "{}")));
    const mask = form.get("mask");
    if (!meta.success || !(mask instanceof File)) return NextResponse.json({ error: "Instance details or mask missing" }, { status: 400 });
    const db = await getDb();
    const saved = await saveInstance(db, await loadSettings(db), id, meta.data, Buffer.from(await mask.arrayBuffer()));
    await touchScene(id);
    return NextResponse.json(saved);
  } catch (e) {
    return apiError(e);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const instanceId = new URL(req.url).searchParams.get("instanceId");
    if (!instanceId) return NextResponse.json({ error: "instanceId missing" }, { status: 400 });
    await deleteInstance(await getDb(), instanceId);
    await touchScene((await params).id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
