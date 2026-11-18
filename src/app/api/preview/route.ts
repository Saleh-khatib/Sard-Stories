import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { FILE_CACHE_CONTROL, fileEtag, isNotModified, servedPath } from "@/server/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A smaller copy of a served image, for display only: page thumbnails and the first view of a large scene.
 * Never a pipeline input (originals, crops and renders stay full size). PNG, cached on disk next to the database.
 * GET /api/preview?src=/api/files/<path>&w=<max side>
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const src = q.get("src") ?? "";
  const w = Math.round(Number(q.get("w")));
  if (!src.startsWith("/api/files/") || !(w >= 64 && w <= 4096)) return NextResponse.json({ error: "src and w (64-4096) are required" }, { status: 400 });
  const abs = servedPath(decodeURIComponent(src.slice("/api/files/".length)));
  if (!abs) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  try {
    const st = await stat(abs);
    const etag = fileEtag(st.size, st.mtimeMs).replace(/"$/, `-${w}"`);
    const headers = { ETag: etag, "Cache-Control": FILE_CACHE_CONTROL, "X-Content-Type-Options": "nosniff" };
    if (isNotModified(req.headers.get("if-none-match"), etag)) return new NextResponse(null, { status: 304, headers });
    const meta = await sharp(abs).metadata();
    // Already small enough: send the original.
    if ((meta.width ?? 0) <= w && (meta.height ?? 0) <= w) return new NextResponse(new Uint8Array(await readFile(abs)), { headers: { ...headers, "Content-Type": "image/png" } });
    const dir = join(process.cwd(), "storage", "previews");
    const file = join(dir, `${createHash("sha1").update(`${abs}|${st.size}|${st.mtimeMs}|${w}`).digest("hex")}.png`);
    let data: Buffer;
    try {
      data = await readFile(file);
    } catch {
      data = await sharp(abs).resize({ width: w, height: w, fit: "inside", kernel: "lanczos3" }).png({ compressionLevel: 6 }).toBuffer();
      await mkdir(dir, { recursive: true });
      await writeFile(file, data);
    }
    return new NextResponse(new Uint8Array(data), { headers: { ...headers, "Content-Type": "image/png" } });
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
