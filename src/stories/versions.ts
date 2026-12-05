import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";
import type { Db } from "../db/client";
import { castMembers, headDetections, instances, orders, sceneRenders, scenes, stories, storyPages, storyTexts, storyVersions } from "../db/schema";
import { STORAGE_ROOT } from "../orders/service";
import { cloneFile } from "../storage/files";
import type { M1Settings } from "../settings/schema";
import { textCheck } from "../server/fonts";
import { ValidationError, createScene, scenesRoot } from "../server/scenes";
import { appendEvent, DEFAULT_ACTOR } from "./events";
import { buildWorkingSnapshot, SnapshotSchema, StorySettingsSchema, type Snapshot } from "./snapshot";
import { publishCheck, type Problem } from "./validate";

/**
 * Story versioning.
 *  - The working copy is what Cast, Scenes and the wizard edit. `draftVersion` is the number it will get when published.
 *  - Publishing freezes the working copy as v{n}: a snapshot plus a copy of its page images and masks, and one frozen
 *    scene per page that orders render. A published version is never changed.
 *  - Editing a published story starts draft v{n+1}; the live version stays until the draft is published.
 *  - Restoring v{k} loads it into the working copy as a new draft (the unpublished work is kept as an autosave first).
 *  - Only a story that was never published (and has no orders) can be deleted; the others can be archived.
 *  - Every action appends to the story's history.
 */

export type Ctx = { db: Db; settings: M1Settings; root?: string; actor?: string };

const now = () => new Date().toISOString();
const rid = (p: string) => `${p}-${randomBytes(4).toString("hex")}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "story";
const storiesDir = (root = STORAGE_ROOT) => join(root, "stories");
const versionDir = (root: string | undefined, storyId: string, n: number) => join(storiesDir(root), storyId, "versions", `v${n}`);
export const versionId = (storyId: string, n: number) => `${storyId}-v${n}`;

export class PublishBlocked extends ValidationError {
  constructor(public problems: Problem[]) {
    super(`The story cannot be published yet: ${problems.map((p) => p.message).join(" ")}`, 422);
  }
}

async function story(db: Db, storyId: string) {
  const [s] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!s) throw new ValidationError("Story not found", 404);
  return s;
}

async function exists(p: string) {
  return stat(p).then(() => true, () => false);
}

async function copyInto(dir: string, files: Record<string, string>) {
  for (const [rel, src] of Object.entries(files)) {
    const to = join(dir, rel);
    await mkdir(dirname(to), { recursive: true });
    await cloneFile(src, to); // a clone: unchanged pages cost no space in each new version
  }
}

/** A new story with a name and nothing else, as the wizard's first step makes it. */
export async function createDraftStory(ctx: Ctx, name: string) {
  const n = name.trim();
  if (!n) throw new ValidationError("Give the story a name", 400);
  const id = `${slug(n)}-${randomBytes(3).toString("hex")}`;
  const at = now();
  await ctx.db.insert(stories).values({ id, name: n, createdAt: at, updatedAt: at, status: "draft", draftVersion: 1 });
  await appendEvent(ctx.db, { storyId: id, storyName: n, action: "created", summary: "Created as a draft", version: 1, actor: ctx.actor });
  return { id, name: n };
}

/**
 * Call after any change to a story's working copy. The first change after a publish starts the next draft;
 * the live version is not touched.
 */
export async function touchDraft(db: Db, storyId: string, actor = DEFAULT_ACTOR): Promise<void> {
  const [s] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!s) return;
  if (s.draftVersion == null) {
    const n = (s.currentVersion ?? 0) + 1;
    await db.update(stories).set({ draftVersion: n, updatedAt: now() }).where(eq(stories.id, storyId));
    await appendEvent(db, { storyId, storyName: s.name, action: "draft_started", version: n, actor, summary: `Started draft v${n}; v${s.currentVersion} stays live until it is published` });
  } else {
    await db.update(stories).set({ updatedAt: now() }).where(eq(stories.id, storyId));
  }
}

/** The wizard saved a step: remember where to resume, and log it. */
export async function saveStep(ctx: Ctx, storyId: string, step: string, label = step): Promise<void> {
  const s = await story(ctx.db, storyId);
  await touchDraft(ctx.db, storyId, ctx.actor);
  await ctx.db.update(stories).set({ draftStep: step }).where(eq(stories.id, storyId));
  await appendEvent(ctx.db, { storyId, storyName: s.name, action: "step_saved", version: s.draftVersion ?? (s.currentVersion ?? 0) + 1, actor: ctx.actor, summary: `Saved ${label}`, data: { step } });
}

/** Rename the story or change its settings (art style, ages, language...). */
export async function updateStory(ctx: Ctx, storyId: string, patch: { name?: string; settings?: unknown }): Promise<void> {
  await story(ctx.db, storyId);
  const set: Partial<typeof stories.$inferInsert> = {};
  if (patch.name !== undefined) { if (!patch.name.trim()) throw new ValidationError("Give the story a name", 400); set.name = patch.name.trim(); }
  if (patch.settings !== undefined) set.settings = StorySettingsSchema.parse(patch.settings);
  if (!Object.keys(set).length) return;
  await ctx.db.update(stories).set(set).where(eq(stories.id, storyId));
  await touchDraft(ctx.db, storyId, ctx.actor);
}

/** Freeze the working copy as the next version and make it live. */
export async function publish(ctx: Ctx, storyId: string, note?: string): Promise<{ version: number }> {
  const s = await story(ctx.db, storyId);
  if (s.status === "archived") throw new ValidationError("Unarchive the story before publishing it", 409);
  if (s.draftVersion == null) throw new ValidationError(`Nothing new to publish: v${s.currentVersion} is live and unchanged`, 409);
  const check = await publishCheck(ctx.db, storyId, ctx.settings.stories, textCheck(ctx.settings.text.styles, ctx.root));
  if (!check.ok) throw new PublishBlocked(check.problems);

  const n = s.draftVersion;
  const { snapshot, files } = await buildWorkingSnapshot(ctx.db, storyId, ctx.settings.masking.maskThreshold);
  const dir = versionDir(ctx.root, storyId, n);
  if (await exists(dir)) {
    // Left by a publish that failed before it was recorded; a recorded version is never replaced.
    const [row] = await ctx.db.select().from(storyVersions).where(and(eq(storyVersions.storyId, storyId), eq(storyVersions.number, n))).limit(1);
    if (row) throw new ValidationError(`v${n} already exists`, 409);
    await rm(dir, { recursive: true, force: true });
  }
  const tmp = `${dir}.tmp`;
  await rm(tmp, { recursive: true, force: true });
  await copyInto(tmp, files);
  await writeFile(join(tmp, "story.json"), JSON.stringify(snapshot, null, 2));
  await rename(tmp, dir);

  const vid = versionId(storyId, n);
  const at = now();
  await ctx.db.transaction(async (tx) => {
    await tx.insert(storyVersions).values({ id: vid, storyId, number: n, kind: "published", snapshot, assetsDir: dir, basedOn: s.currentVersion, actor: ctx.actor ?? DEFAULT_ACTOR, note: note ?? null, createdAt: at });
    // One frozen scene per page, pointing at the version's own copies: this is what orders render.
    for (const p of snapshot.pages) {
      const sceneId = `${vid}-p${p.number}`;
      await tx.insert(scenes).values({ id: sceneId, name: `${snapshot.name} v${n} · page ${p.number}`, originalPath: join(dir, p.image), width: p.width, height: p.height, createdAt: at, storyVersionId: vid });
      for (const [i, z] of snapshot.zones.filter((x) => x.pageId === p.id).entries()) {
        await tx.insert(instances).values({ id: `${z.id}-v${n}`, sceneId, kind: z.kind, slotKey: z.slotKey, ageStage: z.ageStage, view: z.view, maskPath: join(dir, z.mask), originalWords: z.originalWords, newWordsTemplate: z.newWordsTemplate, sortOrder: i, castId: z.characterId, anchor: z.anchor, visibleFeatures: z.visibleFeatures });
      }
    }
    await tx.update(stories).set({ status: "published", currentVersion: n, draftVersion: null, draftStep: null, updatedAt: at }).where(eq(stories.id, storyId));
  });
  await appendEvent(ctx.db, { storyId, storyName: snapshot.name, action: "published", version: n, actor: ctx.actor, summary: `v${n} published`, data: { pages: snapshot.pages.length, characters: snapshot.characters.length, zones: snapshot.zones.length, note: note ?? null } });
  return { version: n };
}

export type VersionSummary = { number: number; createdAt: string; basedOn: number | null; actor: string; note: string | null; pages: number; characters: number; zones: number; live: boolean };

export async function listVersions(db: Db, storyId: string): Promise<VersionSummary[]> {
  const s = await story(db, storyId);
  const rows = await db.select().from(storyVersions).where(and(eq(storyVersions.storyId, storyId), eq(storyVersions.kind, "published"))).orderBy(desc(storyVersions.number));
  return rows.map((r) => {
    const snap = SnapshotSchema.parse(r.snapshot);
    return { number: r.number!, createdAt: r.createdAt, basedOn: r.basedOn, actor: r.actor, note: r.note, pages: snap.pages.length, characters: snap.characters.length, zones: snap.zones.length, live: r.number === s.currentVersion };
  });
}

export async function getVersion(db: Db, storyId: string, n: number): Promise<{ snapshot: Snapshot; assetsDir: string; createdAt: string }> {
  const [row] = await db.select().from(storyVersions).where(and(eq(storyVersions.storyId, storyId), eq(storyVersions.number, n), eq(storyVersions.kind, "published"))).limit(1);
  if (!row) throw new ValidationError(`v${n} not found`, 404);
  return { snapshot: SnapshotSchema.parse(row.snapshot), assetsDir: row.assetsDir, createdAt: row.createdAt };
}

/** The frozen scenes of a version, in page order: what an order for that version renders. */
export async function scenesForVersion(db: Db, storyId: string, n: number): Promise<string[]> {
  const { snapshot } = await getVersion(db, storyId, n);
  return snapshot.pages.map((p) => `${versionId(storyId, n)}-p${p.number}`);
}

/**
 * Replace a story's working copy with a snapshot (restore), or fill a new story from one (duplicate).
 * `source` says where each asset of the snapshot is on disk.
 */
export async function loadIntoWorking(ctx: Ctx, storyId: string, snap: Snapshot, source: (rel: string) => string): Promise<void> {
  const { db } = ctx;
  const keepPages = new Set(snap.pages.map((p) => p.id));
  const oldPages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId));
  const working = oldPages.length ? await db.select().from(scenes).where(and(inArray(scenes.storyPageId, oldPages.map((p) => p.id)), isNull(scenes.storyVersionId))) : [];

  // Zones are replaced wholesale; a zone with render history is kept (history is never deleted).
  for (const sc of working) {
    for (const inst of await db.select().from(instances).where(eq(instances.sceneId, sc.id))) {
      const used = await db.select({ id: sceneRenders.id }).from(sceneRenders).where(eq(sceneRenders.instanceId, inst.id)).limit(1);
      if (!used.length) await db.delete(instances).where(eq(instances.id, inst.id));
    }
  }
  // Pages that are not in the snapshot go, with their detections and working scenes.
  // Text is replaced wholesale too.
  await db.delete(storyTexts).where(eq(storyTexts.storyId, storyId));
  for (const p of oldPages.filter((x) => !keepPages.has(x.id))) {
    await db.delete(headDetections).where(eq(headDetections.pageId, p.id));
    for (const sc of working.filter((x) => x.storyPageId === p.id)) {
      const left = await db.select({ id: instances.id }).from(instances).where(eq(instances.sceneId, sc.id)).limit(1);
      if (left.length) await db.update(scenes).set({ storyPageId: null }).where(eq(scenes.id, sc.id));
      else { await db.delete(scenes).where(eq(scenes.id, sc.id)); await rm(join(scenesRoot(ctx.root), sc.id), { recursive: true, force: true }); }
    }
    await db.delete(storyPages).where(eq(storyPages.id, p.id));
  }
  const pagesDir = join(storiesDir(ctx.root), storyId, "pages");
  await mkdir(pagesDir, { recursive: true });
  for (const p of snap.pages) {
    const old = oldPages.find((x) => x.id === p.id);
    const imagePath = old?.imagePath ?? join(pagesDir, `p${String(p.number).padStart(3, "0")}.png`);
    if (source(p.image) !== imagePath) await cloneFile(source(p.image), imagePath);
    const row = { storyId, number: p.number, imagePath, width: p.width, height: p.height, noCharacters: p.noCharacters, layout: p.layout };
    await db.insert(storyPages).values({ id: p.id, ...row }).onConflictDoUpdate({ target: storyPages.id, set: row });
  }

  // Characters: the snapshot's, with tags released by removed ones.
  const keepCast = new Set(snap.characters.map((c) => c.id));
  const oldCast = await db.select().from(castMembers).where(eq(castMembers.storyId, storyId));
  const gone = oldCast.filter((c) => !keepCast.has(c.id)).map((c) => c.id);
  if (gone.length) {
    await db.update(headDetections).set({ castId: null }).where(inArray(headDetections.castId, gone));
    await db.update(headDetections).set({ suggestedCastId: null, suggestedScore: null }).where(inArray(headDetections.suggestedCastId, gone));
    await db.delete(castMembers).where(inArray(castMembers.id, gone));
  }
  for (const [i, c] of snap.characters.entries()) {
    const row = { storyId, name: c.name, tag: c.tag, parentId: c.parentId, ageYears: c.ageYears, notes: c.notes, role: c.role, gender: c.gender, allowedGenders: c.allowedGenders, nameMaxLength: c.nameMaxLength, personalise: c.personalise, sortOrder: i };
    await db.insert(castMembers).values({ id: c.id, ...row }).onConflictDoUpdate({ target: castMembers.id, set: row });
  }

  // Zones, page by page, on each page's working scene (made from the page if it has none).
  for (const p of snap.pages) {
    const zones = snap.zones.filter((z) => z.pageId === p.id);
    let [scene] = await db.select().from(scenes).where(and(eq(scenes.storyPageId, p.id), isNull(scenes.storyVersionId))).limit(1);
    const bytes = await readFile(source(p.image));
    if (!scene && zones.length) scene = await createScene(db, { name: `${snap.name} · page ${p.number}`, data: bytes, from: source(p.image), root: ctx.root, storyPageId: p.id });
    if (!scene) continue;
    const meta = await sharp(bytes).metadata();
    if (source(p.image) !== scene.originalPath) await cloneFile(source(p.image), scene.originalPath);
    await db.update(scenes).set({ width: meta.width ?? p.width, height: meta.height ?? p.height }).where(eq(scenes.id, scene.id));
    const maskDir = join(scenesRoot(ctx.root), scene.id, "masks");
    await mkdir(maskDir, { recursive: true });
    for (const [i, z] of zones.entries()) {
      const maskPath = join(maskDir, `${z.id}.png`);
      await cloneFile(source(z.mask), maskPath);
      const row = { sceneId: scene.id, kind: z.kind, slotKey: z.slotKey, ageStage: z.ageStage, view: z.view, maskPath, originalWords: z.originalWords, newWordsTemplate: z.newWordsTemplate, sortOrder: i, castId: z.characterId, anchor: z.anchor, visibleFeatures: z.visibleFeatures };
      await db.insert(instances).values({ id: z.id, ...row }).onConflictDoUpdate({ target: instances.id, set: row });
    }
  }
  for (const [i, t] of snap.texts.entries()) {
    await db.insert(storyTexts).values({ id: t.id, storyId, pageId: t.pageId, style: t.style, text: t.text, textAr: t.textAr, plainNames: t.plainNames, box: t.box, look: t.look, sortOrder: i });
  }
  await db.update(stories).set({ name: snap.name, settings: snap.settings, updatedAt: now() }).where(eq(stories.id, storyId));
}

/** Keep the working copy as an autosave (not a version number) before something replaces it. */
async function autosave(ctx: Ctx, storyId: string, note: string): Promise<string> {
  const { snapshot, files } = await buildWorkingSnapshot(ctx.db, storyId, ctx.settings.masking.maskThreshold);
  const id = `${storyId}-auto-${Date.now().toString(36)}`;
  const dir = join(storiesDir(ctx.root), storyId, "versions", id.slice(storyId.length + 1));
  await copyInto(dir, files);
  await writeFile(join(dir, "story.json"), JSON.stringify(snapshot, null, 2));
  await ctx.db.insert(storyVersions).values({ id, storyId, number: null, kind: "autosave", snapshot, assetsDir: dir, basedOn: null, actor: ctx.actor ?? DEFAULT_ACTOR, note, createdAt: now() });
  return id;
}

/** Bring back v{k} as the working copy, as a new draft. The live version and every published version stay as they are. */
export async function restore(ctx: Ctx, storyId: string, k: number): Promise<{ draftVersion: number; autosave: string | null }> {
  const s = await story(ctx.db, storyId);
  const v = await getVersion(ctx.db, storyId, k);
  const kept = s.draftVersion != null ? await autosave(ctx, storyId, `Unpublished draft v${s.draftVersion}, kept before restoring v${k}`) : null;
  await loadIntoWorking(ctx, storyId, v.snapshot, (rel) => join(v.assetsDir, rel));
  const draft = (s.currentVersion ?? 0) + 1;
  await ctx.db.update(stories).set({ draftVersion: draft, draftStep: null }).where(eq(stories.id, storyId));
  await appendEvent(ctx.db, { storyId, storyName: v.snapshot.name, action: "restored", version: draft, actor: ctx.actor, summary: `Restored v${k} as draft v${draft}`, data: { from: k, autosave: kept } });
  return { draftVersion: draft, autosave: kept };
}

/** A new draft story with a copy of this story's working copy (pages, characters, zones and settings). */
export async function duplicate(ctx: Ctx, storyId: string, name?: string): Promise<{ id: string; name: string }> {
  const s = await story(ctx.db, storyId);
  const { snapshot, files } = await buildWorkingSnapshot(ctx.db, storyId, ctx.settings.masking.maskThreshold);
  const newName = name?.trim() || `${s.name} (copy)`;
  const id = `${slug(newName)}-${randomBytes(3).toString("hex")}`;
  // Fresh ids for everything, mapped consistently.
  const pageIds = new Map(snapshot.pages.map((p) => [p.id, `${id}-p${p.number}`]));
  const castIds = new Map(snapshot.characters.map((c) => [c.id, rid("cast")]));
  const zoneIds = new Map(snapshot.zones.map((z) => [z.id, rid("inst")]));
  const copy: Snapshot = {
    ...snapshot,
    name: newName,
    pages: snapshot.pages.map((p) => ({ ...p, id: pageIds.get(p.id)! })),
    characters: snapshot.characters.map((c) => ({ ...c, id: castIds.get(c.id)!, parentId: c.parentId ? castIds.get(c.parentId) ?? null : null })),
    zones: snapshot.zones.map((z) => ({ ...z, id: zoneIds.get(z.id)!, pageId: pageIds.get(z.pageId)!, characterId: z.characterId ? castIds.get(z.characterId) ?? null : null, mask: z.mask.replace(z.id, zoneIds.get(z.id)!) })),
    texts: snapshot.texts.map((t) => ({ ...t, id: rid("text"), pageId: pageIds.get(t.pageId)! })),
  };
  const sourceOf = new Map(Object.entries(files));
  for (const z of snapshot.zones) sourceOf.set(copy.zones.find((c) => c.id === zoneIds.get(z.id))!.mask, files[z.mask]!);
  const at = now();
  await ctx.db.insert(stories).values({ id, name: newName, createdAt: at, updatedAt: at, status: "draft", draftVersion: 1, settings: snapshot.settings });
  await loadIntoWorking(ctx, id, copy, (rel) => sourceOf.get(rel)!);
  await appendEvent(ctx.db, { storyId: id, storyName: newName, action: "created", version: 1, actor: ctx.actor, summary: `Created as a copy of ${s.name}`, data: { from: storyId } });
  await appendEvent(ctx.db, { storyId, storyName: s.name, action: "duplicated", actor: ctx.actor, summary: `Duplicated as ${newName}`, data: { to: id } });
  return { id, name: newName };
}

export async function archive(ctx: Ctx, storyId: string): Promise<void> {
  const s = await story(ctx.db, storyId);
  if (s.status === "archived") return;
  await ctx.db.update(stories).set({ status: "archived", updatedAt: now() }).where(eq(stories.id, storyId));
  await appendEvent(ctx.db, { storyId, storyName: s.name, action: "archived", version: s.currentVersion, actor: ctx.actor, summary: "Archived: hidden from new orders" });
}

export async function unarchive(ctx: Ctx, storyId: string): Promise<void> {
  const s = await story(ctx.db, storyId);
  if (s.status !== "archived") return;
  const status = s.currentVersion != null ? "published" : "draft";
  await ctx.db.update(stories).set({ status, updatedAt: now() }).where(eq(stories.id, storyId));
  await appendEvent(ctx.db, { storyId, storyName: s.name, action: "unarchived", version: s.currentVersion, actor: ctx.actor, summary: `Unarchived as ${status}` });
}

/** Delete a story that was never published and has no orders. Published stories can only be archived. */
export async function deleteDraftStory(ctx: Ctx, storyId: string): Promise<void> {
  const { db } = ctx;
  const s = await story(db, storyId);
  if (s.currentVersion != null) throw new ValidationError("A published story cannot be deleted. Archive it instead.", 409);
  const used = await db.select({ id: orders.id }).from(orders).where(eq(orders.storyId, storyId)).limit(1);
  if (used.length) throw new ValidationError("This story has orders, so it cannot be deleted. Archive it instead.", 409);
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId));
  const working = pages.length ? await db.select().from(scenes).where(inArray(scenes.storyPageId, pages.map((p) => p.id))) : [];
  for (const sc of working) {
    await db.delete(instances).where(eq(instances.sceneId, sc.id));
    await db.delete(scenes).where(eq(scenes.id, sc.id));
    await rm(join(scenesRoot(ctx.root), sc.id), { recursive: true, force: true });
  }
  await db.delete(headDetections).where(eq(headDetections.storyId, storyId));
  await db.delete(storyTexts).where(eq(storyTexts.storyId, storyId));
  await db.delete(castMembers).where(eq(castMembers.storyId, storyId));
  await db.delete(storyPages).where(eq(storyPages.storyId, storyId));
  await db.delete(storyVersions).where(eq(storyVersions.storyId, storyId));
  await db.delete(stories).where(eq(stories.id, storyId));
  await rm(join(storiesDir(ctx.root), storyId), { recursive: true, force: true });
  await appendEvent(db, { storyId, storyName: s.name, action: "deleted", actor: ctx.actor, summary: "Deleted (it was never published)" });
}

/** Order counts per story, for the Library. */
export async function orderCounts(db: Db): Promise<Map<string, number>> {
  const rows = await db.select({ storyId: orders.storyId }).from(orders).where(isNotNull(orders.storyId));
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.storyId!, (m.get(r.storyId!) ?? 0) + 1);
  return m;
}
