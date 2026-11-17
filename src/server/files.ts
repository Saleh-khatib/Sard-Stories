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
