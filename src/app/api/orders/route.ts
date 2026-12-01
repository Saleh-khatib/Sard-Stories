import { NextResponse } from "next/server";
import { ValidationError } from "@/server/scenes";
import { storyCtx, storyError } from "@/server/story-http";
import { createStoryOrder, listOrders, type NewOrderPerson } from "@/orders/story-orders";
import { countHeads } from "@/pipeline/sidecar";
import type { Gender } from "@/stories/tokens";
import { eq } from "drizzle-orm";
import { orders } from "@/db/schema";
import { startSheets } from "@/orders/service";
import { enqueueOrder } from "@/queue/render-queue";
import { withQueue } from "@/server/render-queue";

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
 * [{ tag, keep?, name?, fullName?, gender? }]) and one file per personalised character, named photo-<tag>. Queues the character sheets.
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
      people.push({ tag, keep: r.keep === true, name: typeof r.name === "string" ? r.name : undefined, fullName: typeof r.fullName === "string" ? r.fullName : undefined, gender: r.gender === "boy" || r.gender === "girl" ? (r.gender as Gender) : undefined, photo, standIn: typeof r.standIn === "string" && r.standIn ? r.standIn : undefined });
    }
    const made = await createStoryOrder(ctx, { storyId: str("storyId"), customer: { name: str("customerName"), phone: str("customerPhone"), notes: str("customerNotes") }, people }, (img) => countHeads(ctx.settings.masking, img));
    // The character sheets start at once; the order then waits at gate 1. Without Redis the order stays a draft and can be started later.
    let queued = true, queueError: string | null = null;
    try {
      await withQueue(ctx.settings.queue.name, (q) => q.getWorkersCount());
      await startSheets(ctx.db, made.id);
      await withQueue(ctx.settings.queue.name, (q) => enqueueOrder(q, made.id));
    } catch (e) {
      queued = false;
      queueError = e instanceof Error ? e.message : String(e);
      await ctx.db.update(orders).set({ status: "draft" }).where(eq(orders.id, made.id));
    }
    return NextResponse.json({ order: made, queued, queueError });
  } catch (e) {
    return storyError(e);
  }
}
