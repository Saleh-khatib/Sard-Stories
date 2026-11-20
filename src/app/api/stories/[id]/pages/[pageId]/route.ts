import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { cropPage, deletePage, replacePage, setLayout, setNoCharacters, splitPage } from "@/stories/content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type P = { params: Promise<{ id: string; pageId: string }> };

/** Replace the page image: multipart "image", PNG. */
export async function PUT(req: Request, { params }: P) {
  try {
    const { id, pageId } = await params;
    const image = (await req.formData()).get("image");
    if (!(image instanceof File)) return NextResponse.json({ error: "Choose the new page image" }, { status: 400 });
    return NextResponse.json(await replacePage(await storyCtx(), id, pageId, Buffer.from(await image.arrayBuffer())));
  } catch (e) {
    return storyError(e);
  }
}

/** { noCharacters?: boolean } (the page has no one to swap), { layout?: "single" | "spread" | "cover" }. */
export async function PATCH(req: Request, { params }: P) {
  try {
    const { id, pageId } = await params;
    const body = (await req.json()) as { noCharacters?: boolean; layout?: string };
    const ctx = await storyCtx();
    if (body.layout !== undefined) {
      if (body.layout !== "single" && body.layout !== "spread" && body.layout !== "cover") return NextResponse.json({ error: "layout is single, spread or cover" }, { status: 400 });
      await setLayout(ctx, id, pageId, body.layout);
    }
    if (body.noCharacters !== undefined) await setNoCharacters(ctx, id, pageId, !!body.noCharacters);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storyError(e);
  }
}

/** { action: "split" } cuts the page into two at the middle; { action: "crop" } trims it to the page shape. */
export async function POST(req: Request, { params }: P) {
  try {
    const { id, pageId } = await params;
    const { action } = (await req.json()) as { action?: string };
    const ctx = await storyCtx();
    if (action === "split") return NextResponse.json(await splitPage(ctx, id, pageId));
    if (action === "crop") return NextResponse.json(await cropPage(ctx, id, pageId));
    return NextResponse.json({ error: "action is split or crop" }, { status: 400 });
  } catch (e) {
    return storyError(e);
  }
}

export async function DELETE(_req: Request, { params }: P) {
  try {
    const { id, pageId } = await params;
    await deletePage(await storyCtx(), id, pageId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storyError(e);
  }
}
