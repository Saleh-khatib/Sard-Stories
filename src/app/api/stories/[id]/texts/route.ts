import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { deleteText, listTexts, saveText } from "@/stories/content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type P = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: P) {
  try {
    return NextResponse.json({ texts: await listTexts((await storyCtx()).db, (await params).id) });
  } catch (e) {
    return storyError(e);
  }
}

/** Add or change a text block: { id?, pageId, style, text, textAr?, plainNames? }. */
export async function POST(req: Request, { params }: P) {
  try {
    const body = (await req.json()) as { id?: string; pageId?: string; style?: string; text?: string; textAr?: string | null; plainNames?: string[] };
    return NextResponse.json({ text: await saveText(await storyCtx(), (await params).id, { id: body.id, pageId: body.pageId ?? "", style: body.style ?? "", text: body.text ?? "", textAr: body.textAr, plainNames: Array.isArray(body.plainNames) ? body.plainNames.map(String) : undefined }) });
  } catch (e) {
    return storyError(e);
  }
}

/** ?textId=<id> */
export async function DELETE(req: Request, { params }: P) {
  try {
    const textId = new URL(req.url).searchParams.get("textId");
    if (!textId) return NextResponse.json({ error: "textId is required" }, { status: 400 });
    await deleteText(await storyCtx(), (await params).id, textId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storyError(e);
  }
}
