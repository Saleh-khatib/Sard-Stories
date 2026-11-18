import { isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { castMembers, orders, stories, storyPages, type StoryStatus } from "../db/schema";
import { StorySettingsSchema, type StorySettings } from "./snapshot";
import { publishCheck } from "./validate";
import { orderCounts } from "./versions";

/** The Library: every story with what the cards and rows show, plus the totals and what needs attention. */

export type LibrarySort = "newest" | "lastEdited" | "mostOrdered";
export type LibraryQuery = { status?: StoryStatus; search?: string; artStyle?: string; age?: number; language?: string; sort?: LibrarySort };
export type LibraryRow = {
  id: string; name: string; status: StoryStatus; currentVersion: number | null; draftVersion: number | null; draftStep: string | null;
  pages: number; characters: number; orders: number; createdAt: string; lastEdited: string; cover: string | null; settings: StorySettings;
};

const urlOf = (p: string) => `/api/files/${p.split("\\").join("/")}`;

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
    if (r.status === "draft") out.push({ storyId: r.id, name: r.name, kind: "draft", detail: r.draftStep ? `Draft, stopped at ${r.draftStep}` : "Draft, never published" });
    const check = await publishCheck(db, r.id);
    const unmapped = check.pages.filter((p) => !p.mapped).length;
    if (unmapped) out.push({ storyId: r.id, name: r.name, kind: "unmapped", detail: `${unmapped} of ${check.pages.length} pages not mapped` });
  }
  return out;
}
