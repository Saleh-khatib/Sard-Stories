import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { deletePage, replacePage, setNoCharacters } from "@/stories/content";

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

/** { noCharacters: boolean }: the page has no one to swap. */
export async function PATCH(req: Request, { params }: P) {
  try {
    const { id, pageId } = await params;
    const body = (await req.json()) as { noCharacters?: boolean };
    await setNoCharacters(await storyCtx(), id, pageId, !!body.noCharacters);
    return NextResponse.json({ ok: true });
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
