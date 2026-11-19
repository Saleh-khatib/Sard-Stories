import { NextResponse } from "next/server";
import { listFonts, saveFont } from "@/server/fonts";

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
    return NextResponse.json({ font: await saveFont(file.name, Buffer.from(await file.arrayBuffer())) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
