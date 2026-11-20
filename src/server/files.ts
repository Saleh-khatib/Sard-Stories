import { join, normalize, sep } from "node:path";

/**
 * Conditional GET for the local file route. Files under the storage roots can be replaced in place
 * (a scene swapped in from the image studio), so responses are cached but always revalidated:
 * the browser asks, and an unchanged file costs a 304 instead of megabytes of PNG.
 */

/** A weak validator from the file's size and modification time. */
export function fileEtag(size: number, mtimeMs: number): string {
  return `W/"${size.toString(36)}-${Math.trunc(mtimeMs).toString(36)}"`;
}

/** True when the request's If-None-Match already names this version (RFC 9110 weak comparison). */
export function isNotModified(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const bare = (t: string) => t.trim().replace(/^W\//, "");
  const want = bare(etag);
  return ifNoneMatch.split(",").some((t) => t.trim() === "*" || bare(t) === want);
}

export const FILE_CACHE_CONTROL = "private, no-cache";

/** The folders the app serves files from. Anything else is refused. */
export const SERVED_ROOTS = ["out/m1", "out/studio", "storage/scenes", "storage/stories", "storage/orders", "storage/fonts", "test-data/scenes", "test-data/masks", "test-data/m2"];

/** The absolute path of a served file from its path under the project ("storage/scenes/x/original.png"), or null if it is not served. */
export function servedPath(rel: string, cwd = process.cwd()): string | null {
  const r = normalize(rel);
  if (r.includes("..") || !SERVED_ROOTS.some((root) => r === root || r.startsWith(root + sep))) return null;
  return join(cwd, r);
}
