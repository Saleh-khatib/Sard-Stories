import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { FILE_CACHE_CONTROL, fileEtag, isNotModified, servedPath } from "@/server/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A smaller copy of a served image, for display only: page thumbnails and the first view of a large scene.
 * Never a pipeline input (originals, crops and renders stay full size). Lossless WebP (the same pixels as a PNG at
 * under half the size), cached on disk next to the database. A picture keeps one cached copy per width: when it
 * changes, its older copies are removed.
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
    const etag = fileEtag(st.size, st.mtimeMs).replace(/"$/, `-${w}w"`);
    const headers = { ETag: etag, "Cache-Control": FILE_CACHE_CONTROL, "X-Content-Type-Options": "nosniff" };
    if (isNotModified(req.headers.get("if-none-match"), etag)) return new NextResponse(null, { status: 304, headers });
    const meta = await sharp(abs).metadata();
    // Already small enough: send the original.
    if ((meta.width ?? 0) <= w && (meta.height ?? 0) <= w) return new NextResponse(new Uint8Array(await readFile(abs)), { headers: { ...headers, "Content-Type": "image/png" } });
    const dir = join(process.cwd(), "storage", "previews");
    // <which picture and width>-<which version of it>: the first part finds older copies of the same preview.
    const which = createHash("sha1").update(`${abs}|${w}`).digest("hex");
    const name = `${which}-${createHash("sha1").update(`${st.size}|${st.mtimeMs}`).digest("hex").slice(0, 16)}.webp`;
    let data: Buffer;
    try {
      data = await readFile(join(dir, name));
    } catch {
      data = await sharp(abs).resize({ width: w, height: w, fit: "inside", kernel: "lanczos3" }).webp({ lossless: true }).toBuffer();
      await mkdir(dir, { recursive: true });
      const tmp = join(dir, `${name}.${process.pid}-${Date.now()}.part`);
      await writeFile(tmp, data);
      await rename(tmp, join(dir, name));
      const old = (await readdir(dir)).filter((f) => f.startsWith(`${which}-`) && f !== name && !f.endsWith(".part"));
      await Promise.all(old.map((f) => rm(join(dir, f), { force: true })));
    }
    return new NextResponse(new Uint8Array(data), { headers: { ...headers, "Content-Type": "image/webp" } });
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
