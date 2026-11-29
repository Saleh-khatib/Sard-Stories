import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { bookPdfPath, pdfStatus, startPdfBuild } from "@/orders/pdf";
import { storyCtx, storyError } from "@/server/story-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Starts building the order's print PDF in the background (it takes several minutes) and answers at once with its
 * status. If a build is already running for the order, that build is returned instead of starting another.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { db } = await storyCtx();
    const id = (await params).id;
    await startPdfBuild(db, id, new URL(req.url).origin);
    return NextResponse.json(await pdfStatus(db, id), { status: 202 });
  } catch (e) {
    return storyError(e);
  }
}

/**
 * `?status`: the running or last build and the file for the current version (see `PdfStatus`).
 * Otherwise downloads the PDF built for the order's current story version (404 until one is built).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { db } = await storyCtx();
    const id = (await params).id;
    if (new URL(req.url).searchParams.has("status")) return NextResponse.json(await pdfStatus(db, id), { headers: { "cache-control": "no-store" } });
    const { path, fileName } = await bookPdfPath(db, id);
    const info = await stat(path).catch(() => null);
    if (!info) return NextResponse.json({ error: "No PDF has been built for this version yet" }, { status: 404 });
    return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
      headers: { "content-type": "application/pdf", "content-length": String(info.size), "content-disposition": `attachment; filename="${fileName}"`, "cache-control": "no-store" },
    });
  } catch (e) {
    return storyError(e);
  }
}
