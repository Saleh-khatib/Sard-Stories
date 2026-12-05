import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMemoryDb } from "../src/db/client";
import { instances, orders, sceneRenders, scenes } from "../src/db/schema";
import { removeOlderPdfs, trimAttempts } from "../src/orders/trim";
import { dedupeByClone } from "../src/storage/dedupe";
import { cloneFile } from "../src/storage/files";

const bytes = (n: number, seed: number) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 31 + seed) % 251));

describe("disk space", () => {
  it("a cloned file has the same bytes and stays independent of its source", async () => {
    const dir = await mkdtemp(join(tmpdir(), "clone-"));
    await writeFile(join(dir, "a.png"), bytes(4096, 1));
    await cloneFile(join(dir, "a.png"), join(dir, "b.png"));
    expect((await readFile(join(dir, "b.png"))).equals(bytes(4096, 1))).toBe(true);
    await writeFile(join(dir, "a.png"), bytes(4096, 2)); // changing the source never changes the clone
    expect((await readFile(join(dir, "b.png"))).equals(bytes(4096, 1))).toBe(true);
  });

  it("dedupe keeps every path and its bytes, and leaves different files alone", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dedupe-"));
    await mkdir(join(dir, "v1"), { recursive: true });
    await mkdir(join(dir, "v2"), { recursive: true });
    await writeFile(join(dir, "v1", "p1.png"), bytes(8192, 3));
    await writeFile(join(dir, "v2", "p1.png"), bytes(8192, 3));
    await writeFile(join(dir, "v2", "p2.png"), bytes(8192, 4));
    const r = await dedupeByClone(dir, 1024);
    expect(r).toMatchObject({ groups: 1, cloned: 1, bytes: 8192 });
    expect((await readFile(join(dir, "v1", "p1.png"))).equals(bytes(8192, 3))).toBe(true);
    expect((await readFile(join(dir, "v2", "p1.png"))).equals(bytes(8192, 3))).toBe(true);
    expect((await readFile(join(dir, "v2", "p2.png"))).equals(bytes(8192, 4))).toBe(true);
  });

  it("trimming removes rejected attempt folders only, and keeps every record", async () => {
    const db = await openMemoryDb();
    const root = await mkdtemp(join(tmpdir(), "trim-"));
    const at = new Date().toISOString();
    await db.insert(orders).values({ id: "o1", name: "x", settingsVersion: 1, createdAt: at });
    await db.insert(scenes).values({ id: "s1", name: "s", originalPath: "x.png", width: 1, height: 1, createdAt: at });
    await db.insert(instances).values({ id: "i1", sceneId: "s1", kind: "character", maskPath: "m.png" });
    const att = (a: string) => join(root, "orders", "o1", "attempts", "i1", a);
    for (const a of ["v1-c1", "v1-c2", "v2-manual"]) {
      await mkdir(att(a), { recursive: true });
      await writeFile(join(att(a), "raw.png"), bytes(2048, 5));
      await writeFile(join(att(a), "composite-crop.png"), bytes(1024, 6));
    }
    const row = (a: string, selected: boolean, candidate: number) => ({ orderId: "o1", instanceId: "i1", version: 1, candidate, status: "ok" as const, outputPath: join(att(a), "raw.png"), compositePath: join(att(a), "composite-crop.png"), selected, inputs: {}, promptVersion: "p", settingsVersion: 1, createdAt: at });
    await db.insert(sceneRenders).values([row("v1-c1", false, 1), row("v1-c2", true, 2), row("v2-manual", false, 3)]);
    const r = await trimAttempts(db, "o1", root);
    expect(r).toEqual({ folders: 2, bytes: 2 * 3072 });
    expect(existsSync(att("v1-c2"))).toBe(true);
    expect(existsSync(att("v1-c1"))).toBe(false);
    expect(existsSync(att("v2-manual"))).toBe(false);
    expect(await db.select().from(sceneRenders)).toHaveLength(3); // the record of each generation stays
  });

  it("keeps only the current book PDF and leaves other files alone", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pdf-"));
    for (const f of ["book-v1.pdf", "book-v2.pdf", "book-v3.pdf", "Customer copy.pdf"]) await writeFile(join(dir, f), bytes(100, 7));
    const r = await removeOlderPdfs(join(dir, "book-v3.pdf"));
    expect(r).toEqual({ files: 2, bytes: 200 });
    expect(existsSync(join(dir, "book-v3.pdf"))).toBe(true);
    expect((await stat(join(dir, "Customer copy.pdf"))).size).toBe(100);
    expect(existsSync(join(dir, "book-v1.pdf"))).toBe(false);
  });
});
