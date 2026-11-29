import { NextResponse } from "next/server";
import { orderBook } from "@/orders/book";
import { storyCtx, storyError } from "@/server/story-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The order's book to flip through: its finished pages, the rest as drawn, and the text with the order's names. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { db, settings } = await storyCtx();
    return NextResponse.json({ ...(await orderBook(db, (await params).id)), styles: settings.text.styles });
  } catch (e) {
    return storyError(e);
  }
}
