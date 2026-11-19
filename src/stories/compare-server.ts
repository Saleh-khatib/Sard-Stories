import { eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { stories } from "../db/schema";
import { ValidationError } from "../server/scenes";
import { compareSnapshots, type Comparison, type Side } from "./compare";
import { urlOf } from "./library";
import { buildWorkingSnapshot } from "./snapshot";
import { getVersion, type Ctx } from "./versions";

/** Which snapshot to compare: a published version number, or the working copy (the draft in progress). */
export type SideRef = number | "working";

// Version folders never change and working pages change only by being written again, so path + size + mtime is a
// safe cache key: each image is hashed once per change.
const hashes = new Map<string, string>();
async function hashFile(path: string): Promise<string> {
  const s = await stat(path);
  const key = `${path}|${s.size}|${s.mtimeMs}`;
  const hit = hashes.get(key);
  if (hit) return hit;
  const h = createHash("sha256");
  await new Promise<void>((res, rej) => createReadStream(path).on("data", (c) => h.update(c)).on("end", () => res()).on("error", rej));
  const out = h.digest("hex");
  hashes.set(key, out);
  return out;
}

async function hashAll(entries: [string, string][]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  let i = 0;
  const worker = async () => { while (i < entries.length) { const [id, path] = entries[i++]!; out[id] = await hashFile(path).catch(() => ""); } };
  await Promise.all(Array.from({ length: Math.min(4, entries.length) }, worker));
  return out;
}

async function loadSide(ctx: Ctx, storyId: string, ref: SideRef): Promise<Side> {
  if (ref === "working") {
    const [s] = await ctx.db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
    if (!s) throw new ValidationError("Story not found", 404);
    const { snapshot, files } = await buildWorkingSnapshot(ctx.db, storyId, ctx.settings.masking.maskThreshold);
    const pageHash = await hashAll(snapshot.pages.map((p) => [p.id, files[p.image]!]));
    return { label: s.draftVersion != null ? `Draft v${s.draftVersion}` : "Working copy", snapshot, pageUrl: (image) => urlOf(files[image]!), pageHash };
  }
  const v = await getVersion(ctx.db, storyId, ref);
  const pageHash = await hashAll(v.snapshot.pages.map((p) => [p.id, join(v.assetsDir, p.image)]));
  return { label: `v${ref}`, snapshot: v.snapshot, pageUrl: (image) => urlOf(join(v.assetsDir, image)), pageHash };
}

/** Two snapshots of one story, side by side: what changed from `a` to `b`. */
export async function compareVersions(ctx: Ctx, storyId: string, a: SideRef, b: SideRef): Promise<Comparison> {
  if (a === b) throw new ValidationError("Choose two different versions to compare");
  const [sa, sb] = await Promise.all([loadSide(ctx, storyId, a), loadSide(ctx, storyId, b)]);
  return compareSnapshots(sa, sb);
}

export function parseSideRef(v: string | null): SideRef {
  if (v === "working") return "working";
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new ValidationError("Compare takes a version number or \"working\"");
  return n;
}
