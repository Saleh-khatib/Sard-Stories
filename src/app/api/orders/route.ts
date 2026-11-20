import { NextResponse } from "next/server";
import { ValidationError } from "@/server/scenes";
import { storyCtx, storyError } from "@/server/story-http";
import { createStoryOrder, listOrders, type NewOrderPerson } from "@/orders/story-orders";
import { countHeads } from "@/pipeline/sidecar";
import type { Gender } from "@/stories/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every order, newest first. */
export async function GET() {
  try {
    return NextResponse.json({ orders: await listOrders(await storyCtx()) });
  } catch (e) {
    return storyError(e);
  }
}

/**
 * A new order, as multipart form data: storyId, customerName, customerPhone, customerNotes, people (JSON:
 * [{ tag, keep?, name?, gender? }]) and one file per personalised character, named photo-<tag>.
 */
export async function POST(req: Request) {
  try {
    const ctx = await storyCtx();
    const form = await req.formData();
    const str = (k: string) => { const v = form.get(k); return typeof v === "string" ? v : ""; };
    let raw: unknown;
    try { raw = JSON.parse(str("people") || "[]"); } catch { throw new ValidationError("people must be JSON", 400); }
    if (!Array.isArray(raw)) throw new ValidationError("people must be a list", 400);
    const people: NewOrderPerson[] = [];
    for (const r of raw as Record<string, unknown>[]) {
      const tag = String(r.tag ?? "");
      const file = form.get(`photo-${tag}`);
      const photo = file instanceof File && file.size ? { data: Buffer.from(await file.arrayBuffer()), fileName: file.name } : undefined;
      people.push({ tag, keep: r.keep === true, name: typeof r.name === "string" ? r.name : undefined, gender: r.gender === "boy" || r.gender === "girl" ? (r.gender as Gender) : undefined, photo });
    }
    const made = await createStoryOrder(ctx, { storyId: str("storyId"), customer: { name: str("customerName"), phone: str("customerPhone"), notes: str("customerNotes") }, people }, (img) => countHeads(ctx.settings.masking, img));
    return NextResponse.json({ order: made });
  } catch (e) {
    return storyError(e);
  }
}
