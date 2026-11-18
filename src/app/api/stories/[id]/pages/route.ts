import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { addPages, reorderPages } from "@/stories/content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Add pages at the end: multipart "pages" files, PNG only, in the order sent. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const form = await req.formData();
    const files = form.getAll("pages").filter((f): f is File => f instanceof File);
    const added = await addPages(await storyCtx(), (await params).id, await Promise.all(files.map(async (f) => ({ name: f.name, data: Buffer.from(await f.arrayBuffer()) }))));
    return NextResponse.json({ added: added.map((p) => ({ id: p.id, number: p.number })) });
  } catch (e) {
    return storyError(e);
  }
}

/** Reorder: { order: [pageId, ...] } listing every page once. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = (await req.json()) as { order?: string[] };
    await reorderPages(await storyCtx(), (await params).id, body.order ?? []);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storyError(e);
  }
}
