import { NextResponse } from "next/server";
import { ValidationError } from "@/server/scenes";
import { storyCtx, storyError } from "@/server/story-http";
import { checkPhoto } from "@/pipeline/photo-check";
import { countHeads } from "@/pipeline/sidecar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Check a photo as it is chosen on the order form (multipart: photo). Nothing is stored. */
export async function POST(req: Request) {
  try {
    const ctx = await storyCtx();
    const file = (await req.formData()).get("photo");
    if (!(file instanceof File) || !file.size) throw new ValidationError("Choose a photo", 400);
    const img = Buffer.from(await file.arrayBuffer());
    return NextResponse.json({ check: await checkPhoto(img, ctx.settings.orders, (b) => countHeads(ctx.settings.masking, b)) });
  } catch (e) {
    return storyError(e);
  }
}
