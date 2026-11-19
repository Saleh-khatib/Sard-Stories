import { and, eq, inArray, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { Db } from "../db/client";
import { castMembers, headDetections, instances, scenes, stories, storyPages, storyTexts } from "../db/schema";
import { stageForAge, suggestCast } from "../pipeline/cast";
import { embedHeads, findHeads, fitProjection } from "../pipeline/sidecar";
import { STORAGE_ROOT } from "../orders/service";
import type { MaskingSettings } from "../settings/schema";
import { GENDERS, type Personalise } from "../stories/characters";
import { appendEvent } from "../stories/events";
import { renameSlot, usesSlot, type Gender } from "../stories/tokens";
import { ValidationError } from "./scenes";

export const storiesRoot = (root = STORAGE_ROOT) => join(root, "stories");
const id = (p: string) => `${p}-${randomBytes(4).toString("hex")}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "story";
const urlOf = (p: string) => `/api/files/${p.split("\\").join("/")}`;

/** Story pages are originals, so they are stored byte for byte and must be PNG. */
export async function createStory(db: Db, a: { name: string; pages: { number: number; data: Buffer }[]; root?: string }) {
  const name = a.name.trim();
  if (!name) throw new ValidationError("Give the story a name", 400);
  if (!a.pages.length) throw new ValidationError("Add at least one page image", 400);
  const storyId = `${slug(name)}-${randomBytes(3).toString("hex")}`;
  const dir = join(storiesRoot(a.root), storyId, "pages");
  await mkdir(dir, { recursive: true });
  const rows = [];
  for (const p of a.pages) {
    let meta;
    try { meta = await sharp(p.data).metadata(); } catch { throw new ValidationError(`Page ${p.number} is not a readable image`, 400); }
    if (meta.format !== "png") throw new ValidationError(`Page ${p.number} must be a lossless PNG (no JPEG or WebP)`, 400);
    const imagePath = join(dir, `p${String(p.number).padStart(2, "0")}.png`);
    await writeFile(imagePath, p.data);
    rows.push({ id: `${storyId}-p${p.number}`, storyId, number: p.number, imagePath, width: meta.width ?? 0, height: meta.height ?? 0 });
  }
  const at = new Date().toISOString();
  await db.insert(stories).values({ id: storyId, name, createdAt: at, updatedAt: at, status: "draft", draftVersion: 1 });
  await db.insert(storyPages).values(rows);
  await appendEvent(db, { storyId, storyName: name, action: "created", version: 1, summary: `Imported with ${rows.length} pages` });
  return { id: storyId, name, pages: rows.length };
}

export async function listStories(db: Db) {
  const rows = await db.select().from(stories).orderBy(stories.createdAt);
  const heads = await db.select({ storyId: headDetections.storyId, castId: headDetections.castId, ignored: headDetections.ignored }).from(headDetections);
  const pages = await db.select({ storyId: storyPages.storyId }).from(storyPages);
  return rows.map((s) => {
    const mine = heads.filter((h) => h.storyId === s.id);
    // tagged: confirmed to a character; ignored: background the author does not want swapped. Both count as sorted.
    return { id: s.id, name: s.name, detected: !!s.detectedAt, pages: pages.filter((p) => p.storyId === s.id).length, heads: mine.length, tagged: mine.filter((h) => h.castId).length, ignored: mine.filter((h) => h.ignored).length };
  });
}

/** Find every head on every page with the local sidecar and compute its identity embedding. Re-running replaces the detections. */
export async function detectStory(db: Db, settings: MaskingSettings, storyId: string, opts: { root?: string; onPage?: (done: number, total: number) => void; fetchImpl?: typeof fetch } = {}) {
  const [story] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) throw new ValidationError("Story not found", 404);
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(storyPages.number);
  const keep = await db.select().from(headDetections).where(eq(headDetections.storyId, storyId));
  const confirmed = keep.filter((h) => h.castId).length;
  if (confirmed) throw new ValidationError(`${confirmed} heads are already tagged. Detection would replace them, so clear the tags first.`, 409);
  await db.delete(headDetections).where(eq(headDetections.storyId, storyId));
  const dir = join(storiesRoot(opts.root), storyId);
  await mkdir(join(dir, "masks"), { recursive: true });
  await mkdir(join(dir, "crops"), { recursive: true });
  let total = 0, done = 0;
  for (const page of pages) {
    const png = await readFile(page.imagePath);
    const found = await findHeads(settings, png, opts.fetchImpl);
    const embeddings = await embedHeads(settings, png, found.heads.map((h) => h.box), found.heads.map((h) => ({ data: h.mask, width: found.width, height: found.height })), opts.fetchImpl);
    const rows = [];
    for (const [i, h] of found.heads.entries()) {
      const hid = id("head");
      const maskPath = join(dir, "masks", `${hid}.png`);
      const raw = Buffer.alloc(h.mask.length);
      for (let k = 0; k < raw.length; k++) if (h.mask[k]) raw[k] = 255;
      await sharp(raw, { raw: { width: found.width, height: found.height, channels: 1 } }).toColourspace("b-w").png({ compressionLevel: 9 }).toFile(maskPath);
      // Thumbnail for the cast screen only (not an edit input); lossless PNG like everything else.
      const b = h.box, pad = Math.round(0.15 * Math.max(b[2] - b[0], b[3] - b[1]));
      const left = Math.max(0, b[0] - pad), top = Math.max(0, b[1] - pad);
      const cropPath = join(dir, "crops", `${hid}.png`);
      await sharp(png).extract({ left, top, width: Math.min(found.width - left, b[2] - b[0] + 2 * pad), height: Math.min(found.height - top, b[3] - b[1] + 2 * pad) }).flatten({ background: "#ffffff" }).resize({ width: 160, height: 160, fit: "inside" }).png().toFile(cropPath);
      rows.push({ id: hid, storyId, pageId: page.id, box: h.box, score: h.score, maskPath, cropPath, embedding: embeddings[i]!, castId: null, suggestedCastId: null, suggestedScore: null, ignored: false });
    }
    if (rows.length) await db.insert(headDetections).values(rows);
    total += rows.length;
    opts.onPage?.(++done, pages.length);
  }
  await db.update(stories).set({ detectedAt: new Date().toISOString() }).where(eq(stories.id, storyId));
  return { pages: pages.length, heads: total };
}

export async function getStory(db: Db, storyId: string, settings?: MaskingSettings) {
  const [story] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) return null;
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(storyPages.number);
  const cast = await db.select().from(castMembers).where(eq(castMembers.storyId, storyId)).orderBy(castMembers.sortOrder);
  const heads = await db.select().from(headDetections).where(eq(headDetections.storyId, storyId));
  const pageNo = new Map(pages.map((p) => [p.id, p]));
  return {
    story: { id: story.id, name: story.name, detected: !!story.detectedAt, tuned: !!story.projection },
    pages: pages.map((p) => ({ id: p.id, number: p.number, width: p.width, height: p.height, url: urlOf(p.imagePath) })),
    cast: cast.map((c) => ({ ...c, ageStage: settings ? stageForAge(c.ageYears, { childMaxYears: settings.castChildMaxYears, teenMaxYears: settings.castTeenMaxYears }) : null })),
    heads: heads.map((h) => ({ id: h.id, page: pageNo.get(h.pageId)?.number ?? 0, box: h.box, score: h.score, cropUrl: urlOf(h.cropPath), maskUrl: urlOf(h.maskPath), castId: h.castId, suggestedCastId: h.suggestedCastId, suggestedScore: h.suggestedScore, ignored: h.ignored, note: h.note })).sort((a, b) => a.page - b.page || a.box[0] - b.box[0]),
  };
}

type Role = "main" | "secondary" | null;

/** One main character per story: making one main makes any other main secondary. Roles belong to persons, not ages. */
async function claimMain(db: Db, storyId: string, castId: string) {
  const mains = (await db.select().from(castMembers).where(eq(castMembers.storyId, storyId))).filter((c) => c.role === "main" && c.id !== castId);
  for (const m of mains) await db.update(castMembers).set({ role: "secondary" }).where(eq(castMembers.id, m.id));
}

export async function addCast(db: Db, storyId: string, a: { name: string; tag?: string; parentId?: string | null; ageYears?: number | null; notes?: string | null; role?: Role }) {
  const name = a.name.trim();
  if (!name) throw new ValidationError("Give the character a name", 400);
  const existing = await db.select().from(castMembers).where(eq(castMembers.storyId, storyId));
  const parent = a.parentId ? existing.find((c) => c.id === a.parentId) : undefined;
  if (a.parentId && !parent) throw new ValidationError("That character was not found", 404);
  if (parent?.parentId) throw new ValidationError("Ages go under a character, not under another age", 400);
  if (a.ageYears != null && (!Number.isInteger(a.ageYears) || a.ageYears < 0 || a.ageYears > 120)) throw new ValidationError("Age must be a whole number of years", 400);
  const base = a.tag?.trim() || (parent ? `${parent.tag}${a.ageYears ?? existing.filter((c) => c.parentId === parent.id).length + 1}` : slug(name).replace(/-/g, ""));
  let tag = base.replace(/[{}\s]/g, "").toLowerCase();
  if (!/^[a-z]/.test(tag)) { if (a.tag?.trim()) throw new ValidationError("A tag starts with a letter and has only letters, digits and _ (for example friend1)", 400); tag = `c${tag}`; }
  if (existing.some((c) => c.tag === tag)) throw new ValidationError(`The tag {${tag}} is already used`, 409);
  if (a.role && parent) throw new ValidationError("Roles are set on the character, not on one of its ages", 400);
  const row = { id: id("cast"), storyId, name, tag, sortOrder: existing.length, parentId: parent?.id ?? null, ageYears: a.ageYears ?? null, notes: a.notes?.trim() || null, role: a.role ?? null };
  await db.insert(castMembers).values(row);
  if (row.role === "main") await claimMain(db, storyId, row.id);
  // The first age under a character takes over the heads already tagged to the character itself.
  if (parent && !existing.some((c) => c.parentId === parent.id)) await db.update(headDetections).set({ castId: row.id }).where(eq(headDetections.castId, parent.id));
  return row;
}

export type CastPatch = {
  name?: string; tag?: string; notes?: string | null; ageYears?: number | null; role?: Role;
  /** Persons only: the text's variables. */
  gender?: Gender | null; allowedGenders?: Gender[]; nameMaxLength?: number | null; personalise?: Personalise | null;
};

export async function updateCast(db: Db, castId: string, a: CastPatch) {
  const [c] = await db.select().from(castMembers).where(eq(castMembers.id, castId)).limit(1);
  if (!c) throw new ValidationError("Character not found", 404);
  const name = a.name?.trim() || c.name;
  const tag = a.tag === undefined ? c.tag : a.tag.replace(/[{}\s]/g, "").toLowerCase();
  if (!tag) throw new ValidationError("The tag cannot be empty", 400);
  if (!/^[a-z][a-z0-9_]*$/.test(tag)) throw new ValidationError("A tag starts with a letter and has only letters, digits and _ (for example friend1)", 400);
  const clash = (await db.select().from(castMembers).where(eq(castMembers.storyId, c.storyId))).some((o) => o.id !== castId && o.tag === tag);
  if (clash) throw new ValidationError(`The tag {${tag}} is already used`, 409);
  if (a.ageYears != null && (!Number.isInteger(a.ageYears) || a.ageYears < 0 || a.ageYears > 120)) throw new ValidationError("Age must be a whole number of years", 400);
  if (a.role && c.parentId) throw new ValidationError("Roles are set on the character, not on one of its ages", 400);
  const textFields = a.gender !== undefined || a.allowedGenders !== undefined || a.nameMaxLength !== undefined || a.personalise !== undefined;
  if (textFields && c.parentId) throw new ValidationError("Gender, name limit and personalising are set on the character, not on one of its ages", 400);
  if (a.gender != null && !GENDERS.includes(a.gender)) throw new ValidationError("Gender is boy or girl", 400);
  const allowed = a.allowedGenders === undefined ? c.allowedGenders : GENDERS.filter((g) => a.allowedGenders!.includes(g));
  if (!allowed.length) throw new ValidationError("Orders must be able to pick at least one gender", 400);
  if (a.nameMaxLength != null && (!Number.isInteger(a.nameMaxLength) || a.nameMaxLength < 1 || a.nameMaxLength > 60)) throw new ValidationError("The name limit is a whole number of letters, 1 to 60", 400);
  if (a.personalise != null && !["required", "optional", "never"].includes(a.personalise)) throw new ValidationError("Personalise is required, optional or never", 400);
  const role = a.role === undefined ? c.role : a.role;
  await db.transaction(async (tx) => {
    await tx.update(castMembers).set({
      name, tag, notes: a.notes === undefined ? c.notes : a.notes?.trim() || null, ageYears: a.ageYears === undefined ? c.ageYears : a.ageYears, role,
      gender: a.gender === undefined ? c.gender : a.gender, allowedGenders: allowed,
      nameMaxLength: a.nameMaxLength === undefined ? c.nameMaxLength : a.nameMaxLength,
      personalise: a.personalise === undefined ? c.personalise : a.personalise,
    }).where(eq(castMembers.id, castId));
    // A person's tag is its token: move every token in the text and the art words with it, and the zones' slot.
    if (tag !== c.tag && !c.parentId) await moveTokens(tx as unknown as Db, c.storyId, c.tag, tag);
  });
  if (role === "main") await claimMain(db, c.storyId, castId);
}

/** The working copy's story pages' scenes (not the frozen copies a publish made). */
async function workingScenes(db: Db, storyId: string) {
  const pageIds = (await db.select({ id: storyPages.id }).from(storyPages).where(eq(storyPages.storyId, storyId))).map((p) => p.id);
  return pageIds.length ? (await db.select({ id: scenes.id }).from(scenes).where(and(inArray(scenes.storyPageId, pageIds), isNull(scenes.storyVersionId)))).map((s) => s.id) : [];
}

async function moveTokens(db: Db, storyId: string, from: string, to: string) {
  for (const t of await db.select().from(storyTexts).where(eq(storyTexts.storyId, storyId))) {
    const text = renameSlot(t.text, from, to), textAr = t.textAr == null ? null : renameSlot(t.textAr, from, to);
    if (text !== t.text || textAr !== t.textAr) await db.update(storyTexts).set({ text, textAr }).where(eq(storyTexts.id, t.id));
  }
  const sceneIds = await workingScenes(db, storyId);
  if (!sceneIds.length) return;
  for (const z of await db.select().from(instances).where(inArray(instances.sceneId, sceneIds))) {
    const slotKey = z.slotKey === from ? to : z.slotKey;
    const tpl = z.newWordsTemplate == null ? null : renameSlot(z.newWordsTemplate, from, to);
    if (slotKey !== z.slotKey || tpl !== z.newWordsTemplate) await db.update(instances).set({ slotKey, newWordsTemplate: tpl }).where(eq(instances.id, z.id));
  }
}

/** Where a character's tokens are still used: the pages of its text blocks and art words. */
export async function tokenUses(db: Db, storyId: string, tag: string): Promise<number[]> {
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId));
  const no = new Map(pages.map((p) => [p.id, p.number]));
  const out = new Set<number>();
  for (const t of await db.select().from(storyTexts).where(eq(storyTexts.storyId, storyId))) if (usesSlot(t.text, tag) || usesSlot(t.textAr ?? "", tag)) out.add(no.get(t.pageId) ?? 0);
  const sceneIds = await workingScenes(db, storyId);
  if (sceneIds.length) {
    const sc = await db.select().from(scenes).where(inArray(scenes.id, sceneIds));
    for (const z of await db.select().from(instances).where(inArray(instances.sceneId, sceneIds))) {
      if (z.newWordsTemplate && usesSlot(z.newWordsTemplate, tag)) out.add(no.get(sc.find((s) => s.id === z.sceneId)?.storyPageId ?? "") ?? 0);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Removing a character (and the ages under it) unassigns its heads; it never deletes detections. A character the
 * text still names cannot be removed: the tokens would no longer read.
 */
export async function removeCast(db: Db, castId: string) {
  const [c] = await db.select().from(castMembers).where(eq(castMembers.id, castId)).limit(1);
  if (!c) throw new ValidationError("Character not found", 404);
  if (!c.parentId) {
    const used = await tokenUses(db, c.storyId, c.tag);
    if (used.length) throw new ValidationError(`${c.name} is still in the story text on ${used.length === 1 ? "page" : "pages"} ${used.join(", ")}. Take {${c.tag}} out of that text first.`, 409);
  }
  const ids = [castId, ...(await db.select().from(castMembers).where(eq(castMembers.parentId, castId))).map((x) => x.id)];
  await db.update(headDetections).set({ castId: null }).where(inArray(headDetections.castId, ids));
  await db.update(headDetections).set({ suggestedCastId: null, suggestedScore: null }).where(inArray(headDetections.suggestedCastId, ids));
  await db.delete(castMembers).where(inArray(castMembers.id, ids));
}

/**
 * The author's decision. `castId` null clears the tag; `ignored` marks background; `note` sets a comment (empty clears it).
 * Heads are tagged to a leaf: a character that has ages under it cannot take heads directly, the author picks the age.
 */
export async function assignHeads(db: Db, headIds: string[], a: { castId?: string | null; ignored?: boolean; note?: string | null }) {
  if (!headIds.length) return;
  if (a.castId) {
    const [target] = await db.select().from(castMembers).where(eq(castMembers.id, a.castId)).limit(1);
    if (!target) throw new ValidationError("Character not found", 404);
    const kids = await db.select().from(castMembers).where(eq(castMembers.parentId, target.id));
    if (kids.length) throw new ValidationError(`${target.name} has ages under it. Pick which age these heads show (${kids.map((k) => k.name).join(", ")}).`, 400);
  }
  const set: Partial<typeof headDetections.$inferInsert> = {};
  if (a.note !== undefined) set.note = a.note?.trim() || null;
  if (a.castId !== undefined || a.ignored !== undefined) { set.suggestedCastId = null; set.suggestedScore = null; }
  if (a.ignored !== undefined) set.ignored = a.ignored;
  if (a.castId !== undefined) { set.castId = a.castId; if (a.castId) set.ignored = false; }
  if (!Object.keys(set).length) return;
  await db.update(headDetections).set(set).where(inArray(headDetections.id, headIds));
}

/** Suggest a cast member for every untagged head, from the heads the author has tagged so far. */
export async function suggestStory(db: Db, settings: MaskingSettings, storyId: string) {
  const [story] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) throw new ValidationError("Story not found", 404);
  const heads = await db.select().from(headDetections).where(eq(headDetections.storyId, storyId));
  if (!heads.some((h) => h.castId)) throw new ValidationError("Tag a few heads first (one per view works best), then ask for suggestions", 400);
  const out = suggestCast(heads.map((h) => ({ id: h.id, embedding: h.embedding, castId: h.castId, ignored: h.ignored, pageId: h.pageId, area: (h.box[2] - h.box[0]) * (h.box[3] - h.box[1]) })), { min: settings.castMatchMin, margin: settings.castMatchMargin, projection: story.projection, largestBoost: settings.castLargestBoost, pagePenalty: settings.castPagePenalty });
  for (const s of out) await db.update(headDetections).set({ suggestedCastId: s.castId, suggestedScore: s.castId ? s.score : null }).where(eq(headDetections.id, s.headId));
  return { suggested: out.filter((s) => s.castId).length, unassigned: out.filter((s) => !s.castId).length };
}

/**
 * Tune: learn a story specific projection from the author's decisions. Tagged heads of one character are pulled together and pushed away
 * from every other tagged character and from heads the author ignored. Untagged heads are left out on purpose: they are the heads we are
 * trying to classify, so treating them as negatives would push them away from the right character.
 */
export async function tuneStory(db: Db, settings: MaskingSettings, storyId: string, fetchImpl?: typeof fetch) {
  const rows = await db.select().from(headDetections).where(eq(headDetections.storyId, storyId));
  const tagged = rows.filter((h) => h.castId);
  const ignored = rows.filter((h) => h.ignored && !h.castId);
  const counts = new Map<string, number>();
  for (const h of tagged) counts.set(h.castId!, (counts.get(h.castId!) ?? 0) + 1);
  if (![...counts.values()].some((n) => n >= 2)) throw new ValidationError("Tag at least two heads of one character before tuning", 400);
  if (tagged.length < settings.castTuneMinTagged) throw new ValidationError(`Tuning only helps once you have tagged more heads (${tagged.length} of ${settings.castTuneMinTagged} so far). Until then, confirming suggestions improves matching on its own.`, 400);
  if (counts.size < 2 && ignored.length < 3) throw new ValidationError("Tuning needs examples of who the character is not: tag a second character or ignore a few background heads first", 400);
  const heads = [...tagged.map((h) => ({ h, label: h.castId! })), ...ignored.map((h) => ({ h, label: `ignored:${h.id}` }))];
  const projection = await fitProjection(settings, heads.map((x) => x.h.embedding), heads.map((x) => x.label), fetchImpl);
  await db.update(stories).set({ projection }).where(eq(stories.id, storyId));
  return { tunedOn: tagged.length, characters: counts.size, negatives: ignored.length };
}

export async function resetTuning(db: Db, storyId: string) {
  await db.update(stories).set({ projection: null }).where(eq(stories.id, storyId));
}
