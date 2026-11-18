import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { storyOrders } from "@/stories/library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Orders made from this story and the version each used. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    return NextResponse.json({ orders: await storyOrders((await storyCtx()).db, (await params).id) });
  } catch (e) {
    return storyError(e);
  }
}
