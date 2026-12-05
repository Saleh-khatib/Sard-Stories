import { readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { sceneRenders } from "../db/schema";
import { STORAGE_ROOT } from "./service";

async function sizeOf(path: string): Promise<number> {
  const s = await stat(path).catch(() => null);
  if (!s) return 0;
  if (!s.isDirectory()) return s.size;
  let n = 0;
  for (const e of await readdir(path)) n += await sizeOf(join(path, e));
  return n;
}

const inside = (dir: string, p: string) => { const r = relative(resolve(dir), resolve(p)); return !!r && !r.startsWith("..") && !r.startsWith("/"); };

/**
 * Deletes the image files of an order's attempts that were not chosen, to free disk space once the book is built.
 * Every attempt's database row stays as it is (inputs, prompt and settings versions, QA scores, cost, status, and the
 * path its output had), so the record of each generation is complete; only the pictures of rejected tries go.
 * Kept: every attempt folder holding a selected attempt's files. Only folders under the order's `attempts` directory
 * are touched. Returns the attempt folders removed and the bytes freed.
 */
export async function trimAttempts(db: Db, orderId: string, root = STORAGE_ROOT): Promise<{ folders: number; bytes: number }> {
  const attemptsDir = join(root, "orders", orderId, "attempts");
  const rows = await db.select({ selected: sceneRenders.selected, outputPath: sceneRenders.outputPath, compositePath: sceneRenders.compositePath }).from(sceneRenders).where(eq(sceneRenders.orderId, orderId));
  const keep = new Set<string>();
  for (const r of rows) if (r.selected) for (const p of [r.outputPath, r.compositePath]) if (p && inside(attemptsDir, p)) keep.add(resolve(dirname(p)));
  let folders = 0, bytes = 0;
  // attempts/<instance>/<attempt>/ : remove every attempt folder that holds no selected attempt.
  for (const inst of await readdir(attemptsDir).catch(() => [] as string[])) {
    const instDir = join(attemptsDir, inst);
    if (!(await stat(instDir)).isDirectory()) continue;
    for (const a of await readdir(instDir)) {
      const dir = resolve(instDir, a);
      if (keep.has(dir) || !(await stat(dir)).isDirectory()) continue;
      bytes += await sizeOf(dir);
      await rm(dir, { recursive: true, force: true });
      folders++;
    }
    if (!(await readdir(instDir)).length) await rm(instDir, { recursive: true, force: true });
  }
  return { folders, bytes };
}

/** Deletes the order's older book PDFs (`book-v<n>.pdf` other than `keep`). Files with other names are left alone. */
export async function removeOlderPdfs(keep: string): Promise<{ files: number; bytes: number }> {
  const dir = dirname(keep);
  let files = 0, bytes = 0;
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    if (!/^book-v\d+\.pdf$/.test(f) || f === basename(keep)) continue;
    bytes += await sizeOf(join(dir, f));
    await rm(join(dir, f), { force: true });
    files++;
  }
  return { files, bytes };
}
