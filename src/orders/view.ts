import { eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { childProfiles, instances, orderScenes, orders, sceneRenders, sceneResults, scenes, stories, type OrderStatus, type PhotoCheck } from "../db/schema";
import { ValidationError } from "../server/scenes";
import type { FeatureCard } from "../pipeline/sheet";
import { urlOf } from "../stories/library";
import { orderOwners, paintedZones } from "./service";

export type ZoneState = "queued" | "generating" | "retrying" | "passed" | "flagged";
export type PageState = "queued" | "generating" | "done" | "flagged" | "error";

export type OrderView = {
  id: string; name: string; status: OrderStatus; createdAt: string; lastError: string | null;
  story: { id: string | null; name: string | null; version: number | null };
  customer: { name: string | null; phone: string | null; notes: string | null };
  estCost: number; actualCost: number;
  people: {
    tag: string; name: string; gender: "boy" | "girl"; photoUrl: string; photoCheck: PhotoCheck | null; featureCard: FeatureCard | null;
    sheets: { stage: string; url: string; approved: boolean; version: number }[]; replaced: number;
  }[];
  pages: {
    sceneId: string; number: number | null; originalUrl: string; resultUrl: string | null; state: PageState; reasons: string[];
    zones: { id: string; tag: string; name: string; state: ZoneState; candidates: number; version: number; reason: string | null }[];
  }[];
};

const pageNumber = (sceneId: string) => { const m = /-p(\d+)$/.exec(sceneId); return m ? Number(m[1]) : null; };

/** Everything the order screen shows: the children with their sheets (gate 1) and each page with its zones' progress. */
export async function orderView(db: Db, orderId: string): Promise<OrderView> {
  const [o] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!o) throw new ValidationError("Order not found", 404);
  const [story] = o.storyId ? await db.select({ name: stories.name }).from(stories).where(eq(stories.id, o.storyId)).limit(1) : [];
  const profiles = await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId));
  const links = await db.select().from(orderScenes).where(eq(orderScenes.orderId, orderId));
  const sceneRows = links.length ? await db.select().from(scenes).where(inArray(scenes.id, links.map((l) => l.sceneId))) : [];
  const zones = links.length ? await db.select().from(instances).where(inArray(instances.sceneId, links.map((l) => l.sceneId))).orderBy(instances.sortOrder) : [];
  const renders = await db.select({ instanceId: sceneRenders.instanceId, version: sceneRenders.version, status: sceneRenders.status, selected: sceneRenders.selected }).from(sceneRenders).where(eq(sceneRenders.orderId, orderId));
  const results = await db.select().from(sceneResults).where(eq(sceneResults.orderId, orderId)).orderBy(sceneResults.id);
  const own = await orderOwners(db, orderId);
  const owners = own.owners;
  const painted = new Set(paintedZones(zones, own).map((z) => z.id));
  const nameOf = new Map(profiles.map((p) => [p.slotKey, p.name]));

  const pages = sceneRows.map((s) => {
    const result = results.filter((r) => r.sceneId === s.id).at(-1);
    const mine = zones.filter((z) => z.sceneId === s.id && painted.has(z.id));
    const zoneViews = mine.map((z) => {
      const rs = renders.filter((r) => r.instanceId === z.id);
      const flag = result?.flaggedInstances.find((f) => f.instanceId === z.id || f.instanceId === "*");
      const version = Math.max(0, ...rs.map((r) => r.version));
      const state: ZoneState = flag ? "flagged" : rs.some((r) => r.selected) ? "passed" : result ? "passed" : rs.length ? (version > 1 ? "retrying" : "generating") : "queued";
      const tag = owners.get(z.slotKey)!;
      return { id: z.id, tag, name: nameOf.get(tag) ?? tag, state, candidates: rs.length, version, reason: flag?.reason ?? null };
    });
    const state: PageState = result ? (result.status === "error" ? "error" : result.status === "flagged" ? "flagged" : "done") : zoneViews.some((z) => z.state !== "queued") ? "generating" : "queued";
    return { sceneId: s.id, number: pageNumber(s.id), originalUrl: urlOf(s.originalPath), resultUrl: result?.path ? urlOf(result.path) : null, state, reasons: result?.flaggedInstances.map((f) => f.reason) ?? [], zones: zoneViews };
  }).sort((a, b) => (a.number ?? 0) - (b.number ?? 0));

  return {
    id: o.id, name: o.name, status: o.status, createdAt: o.createdAt, lastError: o.lastError,
    story: { id: o.storyId, name: story?.name ?? null, version: o.storyVersion },
    customer: { name: o.customerName, phone: o.customerPhone, notes: o.customerNotes },
    estCost: o.estCost, actualCost: o.actualCost,
    people: profiles.map((p) => ({
      tag: p.slotKey, name: p.name, gender: p.gender, photoUrl: urlOf(p.photoPath), photoCheck: p.photoCheck ?? null, featureCard: (p.featureCard as FeatureCard | null) ?? null,
      sheets: Object.entries(p.sheets ?? {}).map(([stage, r]) => ({ stage, url: urlOf(r!.path), approved: r!.approved, version: r!.version ?? 1 })),
      replaced: new Set((p.sheetHistory ?? []).map((h) => h.version)).size,
    })),
    pages,
  };
}
