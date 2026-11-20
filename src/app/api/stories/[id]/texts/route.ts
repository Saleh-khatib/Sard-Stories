import { NextResponse } from "next/server";
import { storyCtx, storyError } from "@/server/story-http";
import { ValidationError } from "@/server/scenes";
import { TextLookSchema, type TextLook } from "@/settings/schema";
import { applyTextEdits, deleteText, listTexts, placeText, saveText } from "@/stories/content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type P = { params: Promise<{ id: string }> };

/** A box of four finite numbers, null to take the text off the page, undefined to leave it as it is. */
function boxOf(b: unknown): { x: number; y: number; w: number; h: number } | null | undefined {
  if (b === undefined) return undefined;
  if (b === null) return null;
  const o = b as Record<string, unknown>;
  const n = (k: string) => (typeof o[k] === "number" && Number.isFinite(o[k]) ? (o[k] as number) : NaN);
  const box = { x: n("x"), y: n("y"), w: n("w"), h: n("h") };
  if (Object.values(box).some(Number.isNaN)) throw new ValidationError("A text box needs x, y, w and h in pixels", 400);
  return box;
}

/** A text's own look, null to set it in its style, undefined to leave it. */
function lookOf(l: unknown): TextLook | null | undefined {
  if (l === undefined || l === null) return l;
  const r = TextLookSchema.safeParse(l);
  if (!r.success) throw new ValidationError("A text look needs a font name, size, colour, glow, alignment and line height", 400);
  return r.data;
}

export async function GET(_req: Request, { params }: P) {
  try {
    return NextResponse.json({ texts: await listTexts((await storyCtx()).db, (await params).id) });
  } catch (e) {
    return storyError(e);
  }
}

/** Add or change a text block: { id?, pageId, style, text, textAr?, plainNames?, box?, look? } (look null sets it in its style). */
export async function POST(req: Request, { params }: P) {
  try {
    const body = (await req.json()) as { id?: string; pageId?: string; style?: string; text?: string; textAr?: string | null; plainNames?: string[]; box?: { x: number; y: number; w: number; h: number } | null; look?: unknown };
    return NextResponse.json({ text: await saveText(await storyCtx(), (await params).id, { id: body.id, pageId: body.pageId ?? "", style: body.style ?? "", text: body.text ?? "", textAr: body.textAr, plainNames: Array.isArray(body.plainNames) ? body.plainNames.map(String) : undefined, box: boxOf(body.box), look: lookOf(body.look) }) });
  } catch (e) {
    return storyError(e);
  }
}

/** Place a text block on its page without touching its words: { textId, box } (box null takes it off). */
export async function PATCH(req: Request, { params }: P) {
  try {
    const body = (await req.json()) as { textId?: string; box?: unknown };
    if (!body.textId) return NextResponse.json({ error: "textId is required" }, { status: 400 });
    return NextResponse.json({ box: await placeText(await storyCtx(), (await params).id, body.textId, boxOf(body.box ?? null) ?? null) });
  } catch (e) {
    return storyError(e);
  }
}

/** Change the words of many texts at once: { edits: [{ id, from, text, plainNames }] }; nothing is saved if any text changed since `from`. */
export async function PUT(req: Request, { params }: P) {
  try {
    const body = (await req.json()) as { edits?: unknown };
    if (!Array.isArray(body.edits)) return NextResponse.json({ error: "edits is required" }, { status: 400 });
    const edits = body.edits.map((e) => {
      const o = (e ?? {}) as Record<string, unknown>;
      if (typeof o.id !== "string" || typeof o.from !== "string" || typeof o.text !== "string" || !Array.isArray(o.plainNames)) throw new ValidationError("Each edit needs id, from, text and plainNames", 400);
      return { id: o.id, from: o.from, text: o.text, plainNames: o.plainNames.map(String) };
    });
    return NextResponse.json({ saved: await applyTextEdits(await storyCtx(), (await params).id, edits) });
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
