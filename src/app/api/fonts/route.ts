import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { listFonts, saveFont } from "@/server/fonts";
import { linkTextFonts } from "@/stories/content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILE = 30 * 1024 * 1024;

/** The font files text styles can use. */
export async function GET() {
  return NextResponse.json({ fonts: await listFonts() });
}

/** Upload one TTF or OTF file. */
export async function POST(req: Request) {
  const file = (await req.formData()).get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a font file to upload." }, { status: 400 });
  if (file.size > MAX_FILE) return NextResponse.json({ error: `${file.name} is larger than 30 MB.` }, { status: 400 });
  try {
    const font = await saveFont(file.name, Buffer.from(await file.arrayBuffer()));
    // Texts imported from a designer's PDF that name this font take it now.
    const linked = await linkTextFonts(await getDb(), [font]);
    return NextResponse.json({ font, linked });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
