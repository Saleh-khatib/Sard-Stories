import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { orderForm } from "@/orders/story-orders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** ?story=<id>: the live version's characters with the output size of each zone, and the Settings an estimate needs. */
export async function GET(req: Request) {
  try {
    return NextResponse.json({ form: await orderForm(await storyCtx(), new URL(req.url).searchParams.get("story") ?? "") });
  } catch (e) {
    return storyError(e);
  }
}
