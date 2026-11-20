import { NextResponse } from "next/server";
import { z } from "zod";
import { approveSheets, resetSheets, startSheets } from "@/orders/service";
import { orderView } from "@/orders/view";
import { enqueueOrder, enqueueScenes } from "@/queue/render-queue";
import { withQueue, workerCount } from "@/server/render-queue";
import { ValidationError } from "@/server/scenes";
import { storyCtx, storyError } from "@/server/story-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** One order: its children with their sheets (gate 1), its pages with each zone's progress, and whether a worker is up. */
export async function GET(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const ctx = await storyCtx();
    const [order, workers] = await Promise.all([orderView(ctx.db, id), workerCount(ctx.settings.queue.name)]);
    return NextResponse.json({ order, workers });
  } catch (e) {
    return storyError(e);
  }
}

const Card = z.object({ hairColor: z.string().trim().min(1), hairStyle: z.string().trim().min(1), skinTone: z.string().trim().min(1), eyes: z.string().trim().min(1), notableFeatures: z.array(z.string().trim().min(1)).max(12) });
const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  z.object({ action: z.literal("approve"), tag: z.string().min(1) }),
  z.object({ action: z.literal("regenerate"), tag: z.string().min(1), featureCard: Card.optional() }),
]);

/** Gate 1: start the sheets, approve a child's sheets (the last approval queues every page), or remake them with a corrected card. */
export async function POST(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const ctx = await storyCtx();
    const parsed = Action.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? "Unknown action", 400);
    const a = parsed.data;
    const q = ctx.settings.queue.name;
    // Reach the queue before changing anything, so a missing Redis never leaves the order half-moved.
    await withQueue(q, (queue) => queue.getWorkersCount());
    if (a.action === "start") {
      await startSheets(ctx.db, id);
      await withQueue(q, (queue) => enqueueOrder(queue, id));
      return NextResponse.json({ ok: true });
    }
    if (a.action === "approve") {
      const { allApproved } = await approveSheets(ctx.db, id, a.tag);
      const pages = allApproved ? await withQueue(q, (queue) => enqueueScenes(ctx.db, queue, id)) : 0;
      return NextResponse.json({ allApproved, pages });
    }
    await resetSheets(ctx.db, id, a.tag, a.featureCard);
    await withQueue(q, (queue) => enqueueOrder(queue, id, { tag: a.tag }));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storyError(e);
  }
}
