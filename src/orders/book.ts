import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { childProfiles, orderScenes, orders, sceneResults, scenes } from "../db/schema";
import { previewPages, urlOf, type Preview } from "../stories/library";
import type { SlotValue } from "../stories/tokens";
import { ValidationError } from "../server/scenes";

export type OrderBook = Preview & { slots: Record<string, SlotValue> };

/**
 * An order's book to flip through: the story version it was made from, with each page the order made replaced by its
 * latest finished picture (pages it did not need stay as drawn), and the text read with the order's names. Pages the
 * order hides are left out.
 */
export async function orderBook(db: Db, orderId: string): Promise<OrderBook> {
  const [o] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!o || !o.storyId) throw new ValidationError("Order not found", 404);
  const base = await previewPages(db, o.storyId, o.storyVersion);

  // A version's frozen scenes are "<version id>-p<page number>" (see publish), so the page number comes from the id.
  const links = await db.select({ sceneId: orderScenes.sceneId, versionId: scenes.storyVersionId }).from(orderScenes)
    .innerJoin(scenes, eq(scenes.id, orderScenes.sceneId)).where(eq(orderScenes.orderId, orderId));
  const results = links.length
    ? await db.select().from(sceneResults).where(and(eq(sceneResults.orderId, orderId), inArray(sceneResults.sceneId, links.map((l) => l.sceneId)))).orderBy(sceneResults.id)
    : [];
  const latest = new Map<string, string | null>();
  for (const r of results) latest.set(r.sceneId, r.path);
  const made = new Map<number, string>();
  for (const l of links) {
    const p = latest.get(l.sceneId);
    const n = l.versionId && l.sceneId.startsWith(`${l.versionId}-p`) ? Number(l.sceneId.slice(l.versionId.length + 2)) : NaN;
    if (p && Number.isInteger(n)) made.set(n, p);
  }

  const slots: Record<string, SlotValue> = {};
  for (const c of base.characters) slots[c.tag] = { name: c.name, gender: c.gender ?? c.allowedGenders[0] ?? "boy" };
  for (const p of await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId))) slots[p.slotKey] = { name: p.name, gender: p.gender, ...(p.fullName ? { fullName: p.fullName } : {}) };

  // Pages the order leaves out (orders.hiddenPages) go, with their text.
  const hidden = new Set(o.hiddenPages ?? []);
  const pages = base.pages.filter((p) => !hidden.has(p.number));
  const kept = new Set(pages.map((p) => p.id));
  return { ...base, name: o.name, pages: pages.map((p) => { const path = made.get(p.number); return path ? { ...p, url: urlOf(path) } : p; }), texts: base.texts.filter((t) => kept.has(t.pageId)), slots };
}
