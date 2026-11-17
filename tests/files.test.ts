import { describe, expect, it } from "vitest";
import { FILE_CACHE_CONTROL, fileEtag, isNotModified } from "../src/server/files";

describe("file route caching", () => {
  const etag = fileEtag(6_994_532, 1_763_400_000_123.7);

  it("makes a weak validator that changes with size or modification time", () => {
    expect(etag).toMatch(/^W\/".+"$/);
    expect(fileEtag(6_994_532, 1_763_400_000_123.7)).toBe(etag);
    expect(fileEtag(6_994_533, 1_763_400_000_123.7)).not.toBe(etag);
    expect(fileEtag(6_994_532, 1_763_400_001_000)).not.toBe(etag);
  });

  it("answers 304 only when the browser already holds this version", () => {
    expect(isNotModified(null, etag)).toBe(false);
    expect(isNotModified(etag, etag)).toBe(true);
    expect(isNotModified(etag.replace(/^W\//, ""), etag)).toBe(true);
    expect(isNotModified(`W/"old", ${etag}`, etag)).toBe(true);
    expect(isNotModified("*", etag)).toBe(true);
    expect(isNotModified(fileEtag(1, 2), etag)).toBe(false);
  });

  it("always revalidates, because a scene file can be replaced in place", () => {
    expect(FILE_CACHE_CONTROL).toContain("no-cache");
    expect(FILE_CACHE_CONTROL).not.toContain("immutable");
  });
});
