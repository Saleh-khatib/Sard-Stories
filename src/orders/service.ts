import type { GoogleGenAI } from "@google/genai";
import { and, eq, inArray } from "drizzle-orm";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Db } from "../db/client";
import { dbRecorder } from "../db/recorder";
import { AGE_STAGES, childProfiles, instances, orderScenes, orders, sceneRenders, sceneResults, scenes, stories, storyVersions, type AgeStage, type InstanceKind, type SheetRef, type View } from "../db/schema";
import { isPersonZone } from "../db/enums";
import { buildAgeSheet } from "../pipeline/agesheet";
import { fillTemplate } from "../pipeline/genai";
import { growHairMask, isLongHair } from "../pipeline/hairmask";
import type { InstanceDef } from "../pipeline/render";
import { runScene, type SceneOutcome } from "../pipeline/scene";
import { buildCharacterSheet, type FeatureCard } from "../pipeline/sheet";
import { limiter, type Schedule } from "../pipeline/studio";
import { ValidationError } from "../server/scenes";
import type { M1Settings } from "../settings/schema";
import { cloneFile } from "../storage/files";

export const STORAGE_ROOT = process.env.STORAGE_ROOT ?? "storage";

export interface SceneInput {
  id: string;
  name: string;
  originalPath: string;
  width: number;
  height: number;
  instances: {
    id: string;
    kind: InstanceKind;
    view?: View;
    ageStage?: AgeStage;
    slotKey?: string;
    maskPath: string;
    originalWords?: string;
    newWordsTemplate?: string;
  }[];
}

export async function importScene(db: Db, input: SceneInput): Promise<void> {
  await db.insert(scenes).values({ id: input.id, name: input.name, originalPath: input.originalPath, width: input.width, height: input.height, createdAt: new Date().toISOString() }).onConflictDoUpdate({ target: scenes.id, set: { name: input.name, originalPath: input.originalPath, width: input.width, height: input.height } });
  // Instances are updated in place: recorded renders point at them, and history is never deleted.
  for (const [i, inst] of input.instances.entries()) {
    const row = { sceneId: input.id, kind: inst.kind, slotKey: inst.slotKey ?? "hero", ageStage: inst.ageStage ?? "child", view: inst.view ?? "front", maskPath: inst.maskPath, originalWords: inst.originalWords ?? null, newWordsTemplate: inst.newWordsTemplate ?? null, sortOrder: i };
    await db.insert(instances).values({ id: inst.id, ...row }).onConflictDoUpdate({ target: instances.id, set: row });
  }
  const keep = new Set(input.instances.map((i) => i.id));
  for (const old of await db.select().from(instances).where(eq(instances.sceneId, input.id))) {
    if (keep.has(old.id)) continue;
    const used = await db.select({ id: sceneRenders.id }).from(sceneRenders).where(eq(sceneRenders.instanceId, old.id)).limit(1);
    if (used.length === 0) await db.delete(instances).where(eq(instances.id, old.id));
  }
}

/** `story` is required for orders made from the Library: an order keeps the exact version it was made from. */
export async function createOrder(db: Db, a: { id: string; name: string; settingsVersion: number; sceneIds: string[]; child: { name: string; gender: "boy" | "girl"; photoPath: string; slotKey?: string }; story?: { storyId: string; storyVersion: number } }): Promise<void> {
  await db.insert(orders).values({ id: a.id, name: a.name, status: "draft", settingsVersion: a.settingsVersion, createdAt: new Date().toISOString(), storyId: a.story?.storyId ?? null, storyVersion: a.story?.storyVersion ?? null });
  for (const sceneId of a.sceneIds) await db.insert(orderScenes).values({ orderId: a.id, sceneId });
  await db.insert(childProfiles).values({ id: `${a.id}-${a.child.slotKey ?? "hero"}`, orderId: a.id, slotKey: a.child.slotKey ?? "hero", name: a.child.name, gender: a.child.gender, photoPath: a.child.photoPath, sheets: {} });
}

async function orderScenesRows(db: Db, orderId: string) {
  const links = await db.select().from(orderScenes).where(eq(orderScenes.orderId, orderId));
  return links.length ? db.select().from(scenes).where(inArray(scenes.id, links.map((l) => l.sceneId))) : [];
}

/** Total cost of everything the order has spent so far: sheets plus every recorded render. */
export async function orderCost(db: Db, orderId: string): Promise<number> {
  const renders = await db.select({ c: sceneRenders.costUsd }).from(sceneRenders).where(eq(sceneRenders.orderId, orderId));
  const profiles = await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId));
  const sheetCost = profiles.flatMap((p) => [...Object.values(p.sheets ?? {}), ...(p.sheetHistory ?? [])]).reduce((a, s) => a + (s?.costUsd ?? 0), 0);
  return renders.reduce((a, r) => a + r.c, 0) + sheetCost;
}

async function refreshOrder(db: Db, orderId: string): Promise<void> {
  const rows = await orderScenesRows(db, orderId);
  const results = await db.select().from(sceneResults).where(eq(sceneResults.orderId, orderId));
  const latest = new Map<string, (typeof results)[number]>();
  for (const r of results) latest.set(r.sceneId, r);
  const all = rows.every((s) => latest.has(s.id));
  // Only the order's current scenes count: results for scenes it no longer links (an older story version) are history.
  const current = rows.map((s) => latest.get(s.id)).filter((r): r is NonNullable<typeof r> => !!r);
  const status = !all ? "running" : current.some((r) => r.status === "error") ? "error" : current.some((r) => r.status === "flagged") ? "flagged" : "done";
  await db.update(orders).set({ status, actualCost: await orderCost(db, orderId) }).where(eq(orders.id, orderId));
}

const sheetPath = (orderId: string, tag: string, stage: AgeStage, version: number, root = STORAGE_ROOT) => join(root, "orders", orderId, "sheets", tag, `${stage}-v${version}.png`);

type Profile = typeof childProfiles.$inferSelect;

/**
 * Which child each zone becomes: a zone's slot key (a character's tag, or the tag of one of its ages) to the slot key
 * of the order's child profile. A zone whose character the order does not personalise has no owner and is left as drawn.
 */
export async function slotOwners(db: Db, orderId: string): Promise<Map<string, string>> {
  return (await orderOwners(db, orderId)).owners;
}

/**
 * `slotOwners`, plus which zone slot keys are painted by a stand-in (another person of the order, see `orders.standIns`).
 * A stand-in's own character and its ages keep their own owner.
 */
export async function orderOwners(db: Db, orderId: string): Promise<{ owners: Map<string, string>; stoodIn: Set<string> }> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  const profiles = await db.select({ slotKey: childProfiles.slotKey }).from(childProfiles).where(eq(childProfiles.orderId, orderId));
  const owners = new Map(profiles.map((p) => [p.slotKey, p.slotKey]));
  const stoodIn = new Set<string>();
  let cast: { id: string; parentId: string | null; tag: string }[] = [];
  if (order?.storyId && order.storyVersion) {
    const [v] = await db.select({ snapshot: storyVersions.snapshot }).from(storyVersions)
      .where(and(eq(storyVersions.storyId, order.storyId), eq(storyVersions.number, order.storyVersion), eq(storyVersions.kind, "published"))).limit(1);
    cast = ((v?.snapshot as { characters?: typeof cast } | undefined)?.characters) ?? [];
    for (const c of cast) {
      const parent = c.parentId ? cast.find((x) => x.id === c.parentId) : undefined;
      if (parent && owners.has(parent.tag)) owners.set(c.tag, parent.tag);
    }
  }
  for (const [from, to] of Object.entries(order?.standIns ?? {})) {
    if (!owners.has(to) || owners.has(from)) continue; // only for a character the order does not personalise itself
    const fromId = cast.find((c) => c.tag === from)?.id;
    for (const tag of [from, ...cast.filter((c) => fromId && c.parentId === fromId).map((c) => c.tag)]) {
      owners.set(tag, to);
      stoodIn.add(tag);
    }
  }
  return { owners, stoodIn };
}

type ZoneLike = { id: string; sceneId: string; slotKey: string; kind: string; ageStage: AgeStage };

/**
 * The zones an order paints, each with who paints it and at what age. A stand-in is painted at their own age: the
 * age stage most of their own person zones in the order's pages use. A person appears once per page: an added-person
 * zone is left as drawn when its person already has another zone on that page (as a stand-in, say).
 */
export function paintedZones<Z extends ZoneLike>(zones: Z[], own: { owners: Map<string, string>; stoodIn: Set<string> }): (Z & { owner: string; stage: AgeStage })[] {
  const { owners, stoodIn } = own;
  const ownStage = new Map<string, AgeStage>();
  const counts = new Map<string, Map<AgeStage, number>>();
  for (const z of zones) {
    const o = owners.get(z.slotKey);
    if (!o || stoodIn.has(z.slotKey) || !isPersonZone(z.kind)) continue;
    const c = counts.get(o) ?? new Map<AgeStage, number>();
    c.set(z.ageStage, (c.get(z.ageStage) ?? 0) + 1);
    counts.set(o, c);
  }
  for (const [o, c] of counts) ownStage.set(o, [...c].sort((a, b) => b[1] - a[1])[0]![0]);
  const painted = zones.flatMap((z) => {
    const owner = owners.get(z.slotKey);
    if (!owner || z.kind === "fixed_person") return [];
    const stage = stoodIn.has(z.slotKey) && isPersonZone(z.kind) ? ownStage.get(owner) ?? z.ageStage : z.ageStage;
    return [{ ...z, owner, stage }];
  });
  return painted.filter((z) => z.kind !== "added_person" || !painted.some((o) => o !== z && o.sceneId === z.sceneId && o.owner === z.owner && isPersonZone(o.kind)));
}

const nextSheetVersion = (p: Profile) => 1 + Math.max(0, ...Object.values(p.sheets ?? {}).map((x) => x?.version ?? 1), ...(p.sheetHistory ?? []).map((h) => h.version));

/** The sheet style note for an order made from a story with an art style; null falls back to the general note. */
async function storyStyleNotes(db: Db, orderId: string, settings: M1Settings): Promise<string | undefined> {
  const [o] = await db.select({ storyId: orders.storyId }).from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!o?.storyId) return undefined;
  const [s] = await db.select({ settings: stories.settings }).from(stories).where(eq(stories.id, o.storyId)).limit(1);
  const style = typeof s?.settings?.artStyle === "string" ? s.settings.artStyle.trim() : "";
  return style ? fillTemplate(settings.prompts.storyStyleNotes, { art_style: style }) : undefined;
}

/** Every profile of the order has every sheet it needs, all approved. */
async function allApproved(db: Db, orderId: string): Promise<boolean> {
  const profiles = await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId));
  return profiles.length > 0 && profiles.every((p) => !!p.sheets?.child && Object.values(p.sheets).every((x) => x?.approved));
}

/**
 * Character sheets for each child of the order (or the one `tag`): the feature card from the photo (unless the
 * operator corrected it), the base sheet, then the other age stages that child's zones use. Sheets start unapproved and
 * the order waits at gate 1; unattended runs pass `autoApprove`. Each regenerate is a new version; nothing is overwritten.
 */
export async function ensureSheets(a: { db: Db; client: GoogleGenAI; settings: M1Settings; orderId: string; tag?: string; autoApprove?: boolean; schedule?: Schedule; root?: string }): Promise<void> {
  const { db, client, settings, orderId } = a;
  const schedule = a.schedule ?? limiter(settings.generation.concurrency);
  const root = a.root ?? STORAGE_ROOT;
  const profiles = (await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId))).filter((p) => !a.tag || p.slotKey === a.tag);
  if (!profiles.length) throw new Error(`Order ${orderId} has no child profile${a.tag ? ` for {${a.tag}}` : ""}`);
  await db.update(orders).set({ status: "sheets" }).where(eq(orders.id, orderId));
  const styleNotes = await storyStyleNotes(db, orderId, settings);
  const sceneRows = await orderScenesRows(db, orderId);
  const inst = sceneRows.length ? await db.select().from(instances).where(inArray(instances.sceneId, sceneRows.map((s) => s.id))) : [];
  const painted = paintedZones(inst, await orderOwners(db, orderId));

  for (const profile of profiles) {
    const mine = painted.filter((i) => isPersonZone(i.kind) && i.owner === profile.slotKey);
    const needed = new Set<AgeStage>(["child", ...mine.map((i) => i.stage)]);
    const sheets: Partial<Record<AgeStage, SheetRef>> = { ...profile.sheets };
    let card = profile.featureCard as FeatureCard | null;
    const version = sheets.child ? (sheets.child.version ?? 1) : nextSheetVersion(profile);
    await mkdir(join(root, "orders", orderId, "sheets", profile.slotKey), { recursive: true });

    if (!sheets.child) {
      const photo = await readFile(profile.photoPath);
      // Style references: the first pages this child appears on, else the order's first pages.
      const withMe = sceneRows.filter((s) => mine.some((i) => i.sceneId === s.id));
      const refs = await Promise.all((withMe.length ? withMe : sceneRows).slice(0, 2).map((s) => readFile(s.originalPath)));
      const built = await buildCharacterSheet(client, { data: photo, mimeType: profile.photoPath.endsWith(".png") ? "image/png" : "image/jpeg" }, refs, settings, card ?? undefined, styleNotes);
      card = built.featureCard;
      const p = sheetPath(orderId, profile.slotKey, "child", version, root);
      await writeFile(p, built.sheet.png);
      sheets.child = { path: p, approved: !!a.autoApprove, costUsd: built.costUsd, version };
    }
    if (!card) throw new Error("Feature card missing");
    const base = await readFile((sheets.child as SheetRef).path);
    for (const stage of AGE_STAGES) {
      if (!needed.has(stage) || sheets[stage]) continue;
      const img = await buildAgeSheet(client, settings, base, card, stage, schedule);
      const p = sheetPath(orderId, profile.slotKey, stage, version, root);
      await writeFile(p, img.png);
      sheets[stage] = { path: p, approved: !!a.autoApprove, costUsd: img.costUsd, version };
    }
    await db.update(childProfiles).set({ sheets, featureCard: card as unknown as Record<string, unknown> }).where(eq(childProfiles.id, profile.id));
  }
  await db.update(orders).set({ status: (await allApproved(db, orderId)) ? "running" : "approve", actualCost: await orderCost(db, orderId) }).where(eq(orders.id, orderId));
}

/** Gate 1: the operator approves one child's sheets. Returns whether every child is now approved (generation may start). */
export async function approveSheets(db: Db, orderId: string, tag: string): Promise<{ allApproved: boolean }> {
  const [p] = await db.select().from(childProfiles).where(and(eq(childProfiles.orderId, orderId), eq(childProfiles.slotKey, tag))).limit(1);
  if (!p) throw new ValidationError(`No child for {${tag}} in this order`, 404);
  if (!p.sheets?.child) throw new ValidationError("The character sheet is not made yet", 409);
  const sheets = Object.fromEntries(Object.entries(p.sheets).map(([k, v]) => [k, { ...v!, approved: true }]));
  await db.update(childProfiles).set({ sheets }).where(eq(childProfiles.id, p.id));
  const all = await allApproved(db, orderId);
  if (all) await db.update(orders).set({ status: "running" }).where(eq(orders.id, orderId));
  return { allApproved: all };
}

/**
 * Regenerate one child's sheets: the current ones move to the history (kept, with their cost) and the next version
 * is made by a sheets job. A corrected feature card is used for it as it is.
 */
export async function resetSheets(db: Db, orderId: string, tag: string, card?: FeatureCard): Promise<void> {
  const [o] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!o) throw new ValidationError("Order not found", 404);
  if (!["draft", "approve", "error"].includes(o.status)) throw new ValidationError(o.status === "sheets" ? "A sheet is being made: wait for it" : "The pictures are being made from the approved sheets; a sheet can no longer change", 409);
  const [p] = await db.select().from(childProfiles).where(and(eq(childProfiles.orderId, orderId), eq(childProfiles.slotKey, tag))).limit(1);
  if (!p) throw new ValidationError(`No child for {${tag}} in this order`, 404);
  const at = new Date().toISOString();
  const moved = Object.entries(p.sheets ?? {}).map(([stage, r]) => ({ stage: stage as AgeStage, path: r!.path, costUsd: r!.costUsd, version: r!.version ?? 1, approved: r!.approved, replacedAt: at }));
  await db.update(childProfiles).set({ sheets: {}, sheetHistory: [...(p.sheetHistory ?? []), ...moved], ...(card ? { featureCard: card as unknown as Record<string, unknown> } : {}) }).where(eq(childProfiles.id, p.id));
  await db.update(orders).set({ status: "sheets", lastError: null }).where(eq(orders.id, orderId));
}

/** Before (re)queuing an order's sheets: only a draft (never started) or a failed order may start. */
export async function startSheets(db: Db, orderId: string): Promise<void> {
  const [o] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!o) throw new ValidationError("Order not found", 404);
  if (o.status !== "draft" && o.status !== "error") throw new ValidationError("This order has already started", 409);
  await db.update(orders).set({ status: "sheets", lastError: null }).where(eq(orders.id, orderId));
}

/**
 * Runs one scene of an order: each zone of a personalised character becomes that character's child (their own sheet,
 * feature card and name); zones of characters the order keeps as drawn are not touched. Stores the result and updates the order.
 */
export async function runSceneForOrder(a: { db: Db; client: GoogleGenAI; settings: M1Settings; orderId: string; sceneId: string; schedule?: Schedule; root?: string; outDir?: string | null }): Promise<SceneOutcome> {
  const { db, client, settings, orderId, sceneId } = a;
  const root = a.root ?? STORAGE_ROOT;
  const profiles = await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId));
  const [scene] = await db.select().from(scenes).where(eq(scenes.id, sceneId)).limit(1);
  if (!profiles.length || !scene) throw new Error("Order or scene not found");
  const own = await orderOwners(db, orderId);
  const rows = await db.select().from(instances).where(and(eq(instances.sceneId, sceneId))).orderBy(instances.sortOrder);
  // Stand-ins are painted at their own age, which their zones on the order's other pages tell.
  const orderZones = own.stoodIn.size ? await db.select().from(instances).where(inArray(instances.sceneId, (await orderScenesRows(db, orderId)).map((s) => s.id))) : rows;
  const painted = new Map(paintedZones(orderZones, own).filter((z) => z.sceneId === sceneId).map((z) => [z.id, z]));

  const people = new Map<string, NonNullable<InstanceDef["person"]>>();
  for (const tag of new Set([...painted.values()].map((z) => z.owner))) {
    const profile = profiles.find((p) => p.slotKey === tag)!;
    const refs = profile.sheets ?? {};
    if (!refs.child) throw new Error(`Character sheet for ${profile.name} not built yet`);
    const unapproved = Object.entries(refs).filter(([, x]) => !x?.approved).map(([k]) => k);
    if (unapproved.length) throw new Error(`Character sheet of ${profile.name} not approved (${unapproved.join(", ")}): the operator must approve it before generation`);
    const sheets: Partial<Record<AgeStage, Buffer>> = {};
    for (const stage of AGE_STAGES) if (refs[stage]) sheets[stage] = await readFile((refs[stage] as SheetRef).path);
    people.set(tag, { sheets, photo: await readFile(profile.photoPath), featureCard: profile.featureCard as unknown as FeatureCard, child: { name: profile.name, gender: profile.gender, tag } });
  }

  const defs: InstanceDef[] = [];
  const fixedMasks: { id: string; mask: Buffer }[] = [];
  const original = await readFile(scene.originalPath);
  const pageMasks = new Map<string, Buffer>();
  for (const r of rows) pageMasks.set(r.id, await readFile(r.maskPath));
  for (const r of rows) {
    if (r.kind === "fixed_person") { fixedMasks.push({ id: r.id, mask: await readFile(r.maskPath) }); continue; }
    const z = painted.get(r.id);
    if (!z) continue; // a character this order keeps as drawn (or a person already on the page)
    const owner = z.owner;
    const kind = r.kind === "art_text" || r.kind === "added_person" ? r.kind : "character";
    const standIn = kind === "character" && own.stoodIn.has(r.slotKey);
    let mask = pageMasks.get(r.id)!;
    let longHair = false;
    // A long-haired person's head zone grows to hold the hair (never over another zone), saved with the order.
    if (kind === "character" && !standIn && isLongHair(people.get(owner)?.featureCard.hairStyle, settings.masking.longHairWords)) {
      const grown = await growHairMask(mask, rows.filter((o) => o.id !== r.id).map((o) => pageMasks.get(o.id)!), settings.masking, original);
      if (grown) {
        const p = join(root, "orders", orderId, "masks", `${r.id}-hair.png`);
        await mkdir(dirname(p), { recursive: true });
        await writeFile(p, grown);
        mask = grown;
        longHair = true;
        pageMasks.set(r.id, grown); // the next zone's hair never grows over this one's
      }
    }
    defs.push({ id: r.id, kind, standIn, longHair, view: r.view, ageStage: z.stage, mask, originalWords: r.originalWords ?? undefined, newWordsTemplate: r.newWordsTemplate ?? undefined, anchor: r.anchor ?? undefined, person: people.get(owner) });
  }

  const first = [...people.values()][0];
  const outcome: SceneOutcome = first && defs.length
    ? await runScene(
      { client, settings, schedule: a.schedule ?? limiter(settings.generation.concurrency), sheets: first.sheets, featureCard: first.featureCard, child: first.child, recorder: dbRecorder(db, orderId), outDir: a.outDir ?? null },
      { id: sceneId, original, instances: defs, fixedMasks },
    )
    : { sceneId, status: "done", image: original, results: [], flagged: [], costUsd: 0, outsideUnionIdentical: true };

  const dir = join(root, "orders", orderId, "scenes");
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${sceneId}.png`);
  // A page the order leaves as drawn is a clone of the story's page: identical bytes, no extra space.
  if (outcome.image.equals(original)) await cloneFile(scene.originalPath, path);
  else await writeFile(path, outcome.image);
  await db.insert(sceneResults).values({ orderId, sceneId, status: outcome.status === "done" ? "done" : "flagged", path, flaggedInstances: outcome.flagged, costUsd: outcome.costUsd, outsideUnionIdentical: outcome.outsideUnionIdentical, createdAt: new Date().toISOString() });
  await refreshOrder(db, orderId);
  return outcome;
}

export async function markSceneError(db: Db, orderId: string, sceneId: string, message: string): Promise<void> {
  await db.insert(sceneResults).values({ orderId, sceneId, status: "error", path: null, flaggedInstances: [{ instanceId: "*", reason: message }], costUsd: 0, outsideUnionIdentical: null, createdAt: new Date().toISOString() });
  await refreshOrder(db, orderId);
}
