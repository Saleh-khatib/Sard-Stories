import { desc, eq, inArray } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isPersonZone } from "../db/enums";
import { childProfiles, instances, orderScenes, orders, scenes, stories, type PhotoCheck } from "../db/schema";
import { snapBox } from "../pipeline/crop";
import { orderEstimate } from "../pipeline/estimate";
import { checkPhoto } from "../pipeline/photo-check";
import { chooseOutputSize } from "../pipeline/size";
import { ValidationError } from "../server/scenes";
import type { M1Settings, OutputSize } from "../settings/schema";
import { personaliseOf, type Personalise } from "../stories/characters";
import type { Snapshot } from "../stories/schema";
import type { Gender } from "../stories/tokens";
import { getVersion, versionId, type Ctx } from "../stories/versions";
import { STORAGE_ROOT } from "./service";

/**
 * Orders made from a published story (M4 step 1). An order keeps the exact version it was made from; each
 * personalised character gets a child profile (name, gender, photo); only pages with their zones are generated.
 */

export type OrderSlot = {
  tag: string; name: string; role: "main" | "secondary" | null; personalise: Personalise;
  gender: Gender | null; allowedGenders: Gender[]; nameMaxLength: number | null;
  /** The output size each of the character's zones needs (for the estimate), and the age stages they use. */
  zones: { size: OutputSize }[]; ageStages: number;
};

type Person = Snapshot["characters"][number];

/** The person a zone belongs to: its character, or the character it is an age of. */
function personOf(snap: Snapshot, z: Snapshot["zones"][number]): Person | undefined {
  const c = snap.characters.find((x) => x.id === z.characterId) ?? snap.characters.find((x) => x.tag === z.slotKey);
  return c?.parentId ? snap.characters.find((x) => x.id === c.parentId) : c;
}

/** The characters an order can personalise, from a published version, with what each would cost to run. */
export function orderSlots(snap: Snapshot, settings: M1Settings): OrderSlot[] {
  return snap.characters.filter((c) => !c.parentId).map((c) => {
    const zones = snap.zones.filter((z) => z.kind !== "fixed_person" && personOf(snap, z)?.id === c.id);
    const sizes = zones.map((z) => {
      const p = snap.pages.find((x) => x.id === z.pageId)!;
      const b = snapBox({ left: z.rect.x, top: z.rect.y, width: z.rect.w, height: z.rect.h }, p.width, p.height, settings.masking.cropPaddingPct);
      return { size: chooseOutputSize(b.width, b.height, settings.generation) };
    });
    return { tag: c.tag, name: c.name, role: c.role, personalise: personaliseOf(c.role, c.personalise), gender: c.gender, allowedGenders: c.allowedGenders, nameMaxLength: c.nameMaxLength,
      zones: sizes, ageStages: new Set(zones.filter((z) => isPersonZone(z.kind)).map((z) => z.ageStage)).size };
  });
}

export const estimateSettings = (s: M1Settings) => ({
  prices: s.models.prices, estimate: s.models.estimate,
  models: { sceneEdit: s.models.sceneEdit, characterSheet: s.models.characterSheet, visionJudge: s.models.visionJudge, featureCard: s.models.featureCard },
  candidates: s.generation.candidates, sheetSize: s.generation.sheetSize, retryPct: s.orders.estimateRetryPct,
});

/** The live published version of a story, for an order. */
async function liveVersion(ctx: Ctx, storyId: string) {
  const [s] = await ctx.db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!s) throw new ValidationError("Story not found", 404);
  if (s.status === "archived") throw new ValidationError("This story is archived. Unarchive it to take orders.", 409);
  if (!s.currentVersion) throw new ValidationError("This story is not published yet. Publish it to take orders.", 409);
  return { story: s, version: { ...(await getVersion(ctx.db, storyId, s.currentVersion)), number: s.currentVersion, id: versionId(storyId, s.currentVersion) } };
}

export type NewOrderPerson = {
  tag: string; keep?: boolean; name?: string; gender?: Gender; photo?: { data: Buffer; fileName: string };
  /** The full name, where the story shows it ({tag.full}); empty reads as the name. */
  fullName?: string;
  /** With `keep`: paint this character's zones as another personalised person of the order (their tag) instead of as drawn. */
  standIn?: string;
};
export type NewOrder = { storyId: string; customer: { name: string; phone?: string; notes?: string }; people: NewOrderPerson[] };

const rid = () => randomBytes(4).toString("hex");
const extOf = (fileName: string) => { const e = fileName.toLowerCase().match(/\.(jpe?g|png|webp|heic|heif)$/)?.[1]; return e === "jpeg" ? "jpg" : e ?? "jpg"; };

/**
 * Make an order from the story's live version. Every character that must be personalised needs a name, a gender it
 * allows and a photo; an optional one is either personalised the same way or kept as drawn. Photos are stored as
 * uploaded under the storage root, each with its check. Nothing runs yet: the order waits as a draft.
 */
export async function createStoryOrder(ctx: Ctx, input: NewOrder, countFaces?: (img: Buffer) => Promise<number>): Promise<{ id: string; estimateUsd: number; checks: Record<string, PhotoCheck> }> {
  const customer = input.customer.name.trim();
  if (!customer) throw new ValidationError("Enter the customer's name", 400);
  const { story, version } = await liveVersion(ctx, input.storyId);
  const snap = version.snapshot;
  const slots = orderSlots(snap, ctx.settings);

  const chosen: { slot: OrderSlot; name: string; fullName: string | null; gender: Gender; photo: { data: Buffer; fileName: string } }[] = [];
  for (const slot of slots) {
    if (slot.personalise === "never") continue;
    const p = input.people.find((x) => x.tag === slot.tag);
    if (!p || p.keep) {
      if (slot.personalise === "required") throw new ValidationError(`${slot.name} is in every order: enter the child's name, gender and photo`, 400);
      continue;
    }
    const name = p.name?.trim() ?? "";
    if (!name) throw new ValidationError(`Enter a name for ${slot.name}`, 400);
    if (slot.nameMaxLength && [...name].length > slot.nameMaxLength) throw new ValidationError(`${slot.name}: the name can have at most ${slot.nameMaxLength} letters in this story`, 400);
    if (!p.gender || !slot.allowedGenders.includes(p.gender)) throw new ValidationError(`${slot.name}: choose ${slot.allowedGenders.length === 1 ? `${slot.allowedGenders[0]}, the only gender this story allows` : "boy or girl"}`, 400);
    if (!p.photo?.data.length) throw new ValidationError(`Add a photo for ${slot.name}`, 400);
    // A full name that is just the name adds nothing: it is kept only when it says more.
    const full = p.fullName?.trim().replace(/\s+/g, " ") ?? "";
    chosen.push({ slot, name, fullName: full && full !== name ? full : null, gender: p.gender, photo: p.photo });
  }
  const unknown = input.people.filter((p) => !slots.some((s) => s.tag === p.tag));
  if (unknown.length) throw new ValidationError(`${unknown.map((u) => `{${u.tag}}`).join(", ")} is not a character in this story`, 400);
  if (!chosen.length) throw new ValidationError("Personalise at least one character", 400);
  const standIns: Record<string, string> = {};
  for (const p of input.people) {
    if (!p.standIn) continue;
    const slot = slots.find((s) => s.tag === p.tag)!;
    if (!p.keep && slot.personalise !== "never") throw new ValidationError(`${slot.name} is personalised, so no one else can be painted in their place`, 400);
    const who = chosen.find((c) => c.slot.tag === p.standIn);
    if (!who) throw new ValidationError(`${slot.name}: {${p.standIn}} is not a personalised person of this order`, 400);
    standIns[p.tag] = p.standIn;
  }

  const checks: Record<string, PhotoCheck> = {};
  for (const c of chosen) checks[c.slot.tag] = await checkPhoto(c.photo.data, ctx.settings.orders, countFaces);

  const id = `ord-${rid()}`;
  const root = ctx.root ?? STORAGE_ROOT;
  const dir = join(root, "orders", id, "photos");
  await mkdir(dir, { recursive: true });

  // The version's frozen pages that have a zone of a personalised character: only these are generated.
  const tags = new Set([...chosen.map((c) => c.slot.tag), ...Object.keys(standIns)].flatMap((tag) => [tag, ...snap.characters.filter((x) => x.parentId && snap.characters.find((p) => p.id === x.parentId)?.tag === tag).map((x) => x.tag)]));
  const frozen = await ctx.db.select({ id: scenes.id }).from(scenes).where(eq(scenes.storyVersionId, version.id));
  const zones = frozen.length ? await ctx.db.select({ sceneId: instances.sceneId, slotKey: instances.slotKey, kind: instances.kind }).from(instances).where(inArray(instances.sceneId, frozen.map((f) => f.id))) : [];
  const sceneIds = [...new Set(zones.filter((z) => z.kind !== "fixed_person" && tags.has(z.slotKey)).map((z) => z.sceneId))];

  const est = orderEstimate(chosen.map((c) => c.slot), estimateSettings(ctx.settings));
  const main = chosen.find((c) => c.slot.role === "main") ?? chosen[0]!;
  const at = new Date().toISOString();
  const files: { path: string; data: Buffer }[] = chosen.map((c) => ({ path: join(dir, `${c.slot.tag}.${extOf(c.photo.fileName)}`), data: c.photo.data }));
  for (const f of files) await writeFile(f.path, f.data);
  await ctx.db.transaction(async (tx) => {
    await tx.insert(orders).values({ id, name: `${main.name} · ${snap.name}`, status: "draft", settingsVersion: ctx.settings.version, estCost: est.usd, createdAt: at,
      storyId: story.id, storyVersion: version.number, customerName: customer, customerPhone: input.customer.phone?.trim() || null, customerNotes: input.customer.notes?.trim() || null, standIns: Object.keys(standIns).length ? standIns : null });
    for (const sceneId of sceneIds) await tx.insert(orderScenes).values({ orderId: id, sceneId });
    for (const [i, c] of chosen.entries()) {
      await tx.insert(childProfiles).values({ id: `${id}-${c.slot.tag}`, orderId: id, slotKey: c.slot.tag, name: c.name, fullName: c.fullName, gender: c.gender, photoPath: files[i]!.path, sheets: {}, photoCheck: checks[c.slot.tag] });
    }
  });
  return { id, estimateUsd: est.usd, checks };
}

export type OrderRow = {
  id: string; name: string; status: string; createdAt: string; storyId: string | null; storyName: string | null; storyVersion: number | null;
  customer: string | null; children: { tag: string; name: string }[]; estCost: number; actualCost: number;
};

/** Every order, newest first, with its story and the children in it. */
export async function listOrders(ctx: Ctx): Promise<OrderRow[]> {
  const rows = await ctx.db.select().from(orders).orderBy(desc(orders.createdAt));
  const kids = rows.length ? await ctx.db.select({ orderId: childProfiles.orderId, slotKey: childProfiles.slotKey, name: childProfiles.name }).from(childProfiles).where(inArray(childProfiles.orderId, rows.map((o) => o.id))) : [];
  const ids = [...new Set(rows.map((o) => o.storyId).filter((x): x is string => !!x))];
  const names = ids.length ? await ctx.db.select({ id: stories.id, name: stories.name }).from(stories).where(inArray(stories.id, ids)) : [];
  return rows.map((o) => ({ id: o.id, name: o.name, status: o.status, createdAt: o.createdAt, storyId: o.storyId, storyName: names.find((n) => n.id === o.storyId)?.name ?? null, storyVersion: o.storyVersion,
    customer: o.customerName, children: kids.filter((k) => k.orderId === o.id).map((k) => ({ tag: k.slotKey, name: k.name })), estCost: o.estCost, actualCost: o.actualCost }));
}

/** What the order form needs for one story: its live version's characters with their costs, and what Settings checks. */
export async function orderForm(ctx: Ctx, storyId: string) {
  const { story, version } = await liveVersion(ctx, storyId);
  return { storyId: story.id, name: version.snapshot.name, version: version.number, slots: orderSlots(version.snapshot, ctx.settings), estimate: estimateSettings(ctx.settings) };
}
