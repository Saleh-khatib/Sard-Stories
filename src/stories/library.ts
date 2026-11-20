import { desc, eq, inArray, isNull } from "drizzle-orm";
import { join } from "node:path";
import type { Db } from "../db/client";
import { textCharacter, type TextCharacter } from "./characters";
import { castMembers, childProfiles, orders, stories, storyPages, type StoryStatus } from "../db/schema";
import { StorySettingsSchema, type StorySettings } from "./snapshot";
import type { TextLook } from "../settings/schema";
import { publishCheck } from "./validate";
import { getVersion, orderCounts } from "./versions";
import { listTexts } from "./content";
import { coverFront, storyPageSize, type Box, type Layout, type PageSize } from "./book";
import { ValidationError } from "../server/scenes";

/** The Library: every story with what the cards and rows show, plus the totals and what needs attention. */

export type LibrarySort = "newest" | "lastEdited" | "mostOrdered";
export type LibraryQuery = { status?: StoryStatus; search?: string; artStyle?: string; age?: number; language?: string; sort?: LibrarySort };
export type LibraryRow = {
  id: string; name: string; status: StoryStatus; currentVersion: number | null; draftVersion: number | null; draftStep: string | null;
  pages: number; characters: number; orders: number; createdAt: string; lastEdited: string; cover: string | null; settings: StorySettings;
};

export const urlOf = (p: string) => `/api/files/${p.split("\\").join("/")}`;

export async function libraryRows(db: Db): Promise<LibraryRow[]> {
  const rows = await db.select().from(stories);
  const pages = await db.select().from(storyPages).orderBy(storyPages.number);
  const people = await db.select({ storyId: castMembers.storyId }).from(castMembers).where(isNull(castMembers.parentId));
  const counts = await orderCounts(db);
  return rows.map((s) => {
    const mine = pages.filter((p) => p.storyId === s.id);
    return {
      id: s.id, name: s.name, status: s.status, currentVersion: s.currentVersion, draftVersion: s.draftVersion, draftStep: s.draftStep,
      pages: mine.length, characters: people.filter((c) => c.storyId === s.id).length, orders: counts.get(s.id) ?? 0,
      createdAt: s.createdAt, lastEdited: s.updatedAt ?? s.createdAt, cover: mine[0] ? urlOf(mine[0].imagePath) : null,
      settings: StorySettingsSchema.parse(s.settings ?? {}),
    };
  });
}

/** Filter and sort. Pure, so the screen and the tests agree. */
export function queryLibrary(rows: LibraryRow[], q: LibraryQuery): LibraryRow[] {
  const text = q.search?.trim().toLowerCase();
  const out = rows.filter((r) =>
    (!q.status || r.status === q.status) &&
    (!text || `${r.name} ${r.settings.tags.join(" ")}`.toLowerCase().includes(text)) &&
    (!q.artStyle || r.settings.artStyle === q.artStyle) &&
    (!q.language || r.settings.language === q.language) &&
    (q.age === undefined || ((r.settings.ageMin ?? 0) <= q.age && q.age <= (r.settings.ageMax ?? 200))));
  const key: Record<LibrarySort, (r: LibraryRow) => string | number> = { newest: (r) => r.createdAt, lastEdited: (r) => r.lastEdited, mostOrdered: (r) => r.orders };
  const k = key[q.sort ?? "lastEdited"];
  return out.sort((a, b) => (k(a) < k(b) ? 1 : k(a) > k(b) ? -1 : a.name.localeCompare(b.name)));
}

export async function libraryStats(db: Db, rows: LibraryRow[]) {
  const total = (await db.select({ id: orders.id }).from(orders)).length;
  return {
    stories: rows.length,
    drafts: rows.filter((r) => r.status === "draft").length,
    published: rows.filter((r) => r.status === "published").length,
    archived: rows.filter((r) => r.status === "archived").length,
    orders: total,
  };
}

export type Attention = { storyId: string; name: string; kind: "draft" | "unmapped"; detail: string };

/** Unfinished drafts, and stories with work in progress whose pages are not all mapped. */
export async function needsAttention(db: Db, rows: LibraryRow[]): Promise<Attention[]> {
  const out: Attention[] = [];
  for (const r of rows) {
    if (r.status === "archived" || r.draftVersion == null) continue;
    if (r.status === "draft") out.push({ storyId: r.id, name: r.name, kind: "draft", detail: r.draftStep ? `Draft, stopped at the ${r.draftStep.replace(/-/g, " ")} step` : "Draft, never published" });
    const check = await publishCheck(db, r.id);
    const unmapped = check.pages.filter((p) => !p.mapped).length;
    if (unmapped) out.push({ storyId: r.id, name: r.name, kind: "unmapped", detail: `${unmapped} of ${check.pages.length} pages not mapped` });
  }
  return out;
}

export type StoryOrder = { id: string; name: string; status: string; storyVersion: number | null; createdAt: string; child: string | null; costUsd: number };

/** The orders made from a story, newest first, with the version each one used. */
export async function storyOrders(db: Db, storyId: string): Promise<StoryOrder[]> {
  const rows = await db.select().from(orders).where(eq(orders.storyId, storyId)).orderBy(desc(orders.createdAt));
  const kids = rows.length ? await db.select().from(childProfiles).where(inArray(childProfiles.orderId, rows.map((o) => o.id))) : [];
  return rows.map((o) => ({ id: o.id, name: o.name, status: o.status, storyVersion: o.storyVersion, createdAt: o.createdAt, child: kids.find((k) => k.orderId === o.id && k.slotKey === "hero")?.name ?? kids.find((k) => k.orderId === o.id)?.name ?? null, costUsd: o.actualCost }));
}

export type PreviewPage = { id: string; number: number; url: string; width: number; height: number; layout: Layout };
export type PreviewText = { id: string; pageId: string; style: string; text: string; textAr: string | null; box: Box | null };
/** The characters as drawn: the preview reads the text with these unless the screen gives other names. */
export type PreviewCharacter = { tag: string; name: string; gender: "boy" | "girl" | null; allowedGenders: ("boy" | "girl")[] };
export type Preview = { name: string; version: number | null; readingDirection: "ltr" | "rtl"; pageSize: PageSize | null;
  /** Which half of the cover picture is the front. */
  coverFront: "left" | "right"; pages: PreviewPage[]; texts: PreviewText[]; characters: PreviewCharacter[] };

/** The pages to flip through: a published version's frozen copies, or the working copy (version null). */
export async function previewPages(db: Db, storyId: string, version?: number | null): Promise<Preview> {
  const [s] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!s) throw new Error(`Story ${storyId} not found`);
  if (version != null) {
    const v = await getVersion(db, storyId, version);
    const set = v.snapshot.settings;
    return { name: v.snapshot.name, version, readingDirection: set.readingDirection, pageSize: storyPageSize(set), coverFront: coverFront(set), pages: v.snapshot.pages.map((p) => ({ id: p.id, number: p.number, url: urlOf(join(v.assetsDir, p.image)), width: p.width, height: p.height, layout: p.layout })),
      texts: v.snapshot.texts.map((t) => ({ id: t.id, pageId: t.pageId, style: t.style, text: t.text, textAr: t.textAr, box: t.box, look: t.look })),
      characters: v.snapshot.characters.filter((c) => !c.parentId).map((c) => ({ tag: c.tag, name: c.name, gender: c.gender, allowedGenders: c.allowedGenders })) };
  }
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(storyPages.number);
  const set = StorySettingsSchema.parse(s.settings ?? {});
  const texts = await listTexts(db, storyId);
  const cast = await db.select().from(castMembers).where(eq(castMembers.storyId, storyId)).orderBy(castMembers.sortOrder);
  return { name: s.name, version: null, readingDirection: set.readingDirection, pageSize: storyPageSize(set), coverFront: coverFront(set), pages: pages.map((p) => ({ id: p.id, number: p.number, url: urlOf(p.imagePath), width: p.width, height: p.height, layout: p.layout })),
    texts: texts.map((t) => ({ id: t.id, pageId: t.pageId, style: t.style, text: t.text, textAr: t.textAr, box: t.box ?? null, look: t.look ?? null })),
    characters: cast.filter((c) => !c.parentId).map((c) => ({ tag: c.tag, name: c.name, gender: c.gender ?? null, allowedGenders: c.allowedGenders })) };
}

export type DraftView = {
  story: { id: string; name: string; status: StoryStatus; currentVersion: number | null; draftVersion: number | null; draftStep: string | null; detected: boolean; settings: StorySettings; createdAt: string; updatedAt: string };
  pages: { id: string; number: number; url: string; width: number; height: number; noCharacters: boolean; layout: Layout }[];
  characters: (TextCharacter & { ages: { id: string; name: string; tag: string; ageYears: number | null }[] })[];
  texts: { id: string; pageId: string; style: string; text: string; textAr: string | null; plainNames: string[]; box: Box | null; look: TextLook | null }[];
};

/** Everything the Create Story wizard shows about a story's working copy, in one read. */
export async function draftView(db: Db, storyId: string): Promise<DraftView> {
  const [s] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!s) throw new ValidationError("Story not found", 404);
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(storyPages.number);
  const cast = await db.select().from(castMembers).where(eq(castMembers.storyId, storyId)).orderBy(castMembers.sortOrder);
  const texts = await listTexts(db, storyId);
  return {
    story: { id: s.id, name: s.name, status: s.status, currentVersion: s.currentVersion, draftVersion: s.draftVersion, draftStep: s.draftStep, detected: !!s.detectedAt, settings: StorySettingsSchema.parse(s.settings ?? {}), createdAt: s.createdAt, updatedAt: s.updatedAt ?? s.createdAt },
    pages: pages.map((p) => ({ id: p.id, number: p.number, url: urlOf(p.imagePath), width: p.width, height: p.height, noCharacters: p.noCharacters, layout: p.layout })),
    characters: cast.filter((c) => !c.parentId).map((c) => ({ ...textCharacter(c), ages: cast.filter((a) => a.parentId === c.id).map((a) => ({ id: a.id, name: a.name, tag: a.tag, ageYears: a.ageYears })) })),
    texts: texts.map((t) => ({ id: t.id, pageId: t.pageId, style: t.style, text: t.text, textAr: t.textAr, plainNames: t.plainNames, box: t.box ?? null, look: t.look ?? null })),
  };
}
