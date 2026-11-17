import { readFile, stat } from "node:fs/promises";
import { join, normalize, sep } from "node:path";
import { NextResponse } from "next/server";
import { FILE_CACHE_CONTROL, fileEtag, isNotModified } from "@/server/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED = ["out/m1", "out/studio", "storage/scenes", "storage/stories", "test-data/scenes", "test-data/masks", "test-data/m2"];
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", json: "application/json", html: "text/html; charset=utf-8" };

export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const rel = normalize(path.join("/"));
  const ok = ALLOWED.some((root) => rel === root || rel.startsWith(root + sep));
  if (!ok || rel.includes("..")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const abs = join(process.cwd(), rel);
  try {
    const st = await stat(abs);
    if (!st.isFile()) return NextResponse.json({ error: "not found" }, { status: 404 });
    const etag = fileEtag(st.size, st.mtimeMs);
    const headers = { ETag: etag, "Cache-Control": FILE_CACHE_CONTROL, "X-Content-Type-Options": "nosniff" };
    // Unchanged since the browser last fetched it: skip reading the file at all.
    if (isNotModified(req.headers.get("if-none-match"), etag)) return new NextResponse(null, { status: 304, headers });
    const data = await readFile(abs);
    const ext = rel.split(".").pop() ?? "";
    return new NextResponse(new Uint8Array(data), { headers: { ...headers, "Content-Type": TYPES[ext] ?? "application/octet-stream" } });
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
