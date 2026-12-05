import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, rename, rm, utimes } from "node:fs/promises";
import { join } from "node:path";
import { cloneFile } from "./files";

async function* walk(dir: string): AsyncGenerator<string> {
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile()) yield p;
  }
}

function hashOf(path: string): Promise<string> {
  return new Promise((ok, fail) => {
    const h = createHash("sha256");
    createReadStream(path).on("data", (c) => h.update(c)).on("end", () => ok(h.digest("hex"))).on("error", fail);
  });
}

export type DedupeResult = { groups: number; cloned: number; bytes: number };

/**
 * Finds files under `root` with identical bytes and turns every duplicate into a copy-on-write clone of the first
 * (written next to it, then renamed over it), so each set of identical files takes the space of one. Paths, names and
 * bytes stay exactly as they were; changing one file later never changes the others. On a disk without clones the
 * files are rewritten as ordinary copies and nothing is saved. Only files of at least `minBytes` are looked at.
 */
export async function dedupeByClone(root: string, minBytes = 256 * 1024, log: (m: string) => void = () => {}): Promise<DedupeResult> {
  const bySize = new Map<number, string[]>();
  for await (const p of walk(root)) {
    const s = await lstat(p);
    if (s.size < minBytes) continue;
    const list = bySize.get(s.size) ?? [];
    list.push(p);
    bySize.set(s.size, list);
  }
  let groups = 0, cloned = 0, bytes = 0;
  for (const [size, paths] of bySize) {
    if (paths.length < 2) continue;
    const byHash = new Map<string, string[]>();
    for (const p of paths) {
      const h = await hashOf(p);
      byHash.set(h, [...(byHash.get(h) ?? []), p]);
    }
    for (const [hash, same] of byHash) {
      if (same.length < 2) continue;
      groups++;
      const [first, ...rest] = same as [string, ...string[]];
      for (const p of rest) {
        const tmp = `${p}.clone-${process.pid}`;
        try {
          const was = await lstat(p);
          await cloneFile(first, tmp);
          if ((await hashOf(tmp)) !== hash) throw new Error(`clone of ${first} differs`);
          await utimes(tmp, was.atime, was.mtime); // keep the file's dates (a PDF's age says whether it is stale)
          await rename(tmp, p);
          cloned++;
          bytes += size;
        } catch (e) {
          await rm(tmp, { force: true });
          log(`skipped ${p}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }
  }
  return { groups, cloned, bytes };
}
