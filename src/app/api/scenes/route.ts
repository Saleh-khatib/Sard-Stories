import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { apiError } from "@/server/http";
import { createScene, listScenes } from "@/server/scenes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ scenes: await listScenes(await getDb()) });
  } catch (e) {
    return apiError(e);
  }
}

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose a PNG file" }, { status: 400 });
    const scene = await createScene(await getDb(), { name: String(form.get("name") ?? file.name.replace(/\.[^.]+$/, "")), data: Buffer.from(await file.arrayBuffer()) });
    return NextResponse.json({ scene: { id: scene.id, name: scene.name, width: scene.width, height: scene.height } });
  } catch (e) {
    return apiError(e);
  }
}
