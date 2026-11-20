import type { Snapshot } from "./schema";

/**
 * What changed between two snapshots of a story (two published versions, or a version and the working draft).
 * Pure, so the screen and the tests agree. Page, character, zone and text ids survive publish and restore, so
 * things are matched by id; a page whose image file differs (by content hash) counts as a new image.
 */

export type PageSide = { number: number; url: string; width: number; height: number };
export type PageDiff = {
  pageId: string;
  status: "same" | "changed" | "added" | "removed";
  a: PageSide | null;
  b: PageSide | null;
  changes: string[];
};
export type Comparison = {
  a: string;
  b: string;
  story: string[];
  pages: PageDiff[];
  counts: { same: number; changed: number; added: number; removed: number };
};
export type Side = { label: string; snapshot: Snapshot; pageUrl: (image: string) => string; pageHash: Record<string, string> };

const q = (s: string, max = 60) => `“${s.length > max ? `${s.slice(0, max - 1)}…` : s}”`;
const list = (xs: string[]) => (xs.length ? xs.join(", ") : "none");
const ages = (min: number | null, max: number | null) => (min == null && max == null ? "any" : `${min ?? "?"}–${max ?? "?"}`);

function storyChanges(a: Snapshot, b: Snapshot): string[] {
  const out: string[] = [];
  if (a.name !== b.name) out.push(`Renamed ${q(a.name)} → ${q(b.name)}`);
  const sa = a.settings, sb = b.settings;
  const field = (label: string, x: string, y: string) => { if (x !== y) out.push(`${label}: ${x || "none"} → ${y || "none"}`); };
  field("Art style", sa.artStyle, sb.artStyle);
  field("Ages", ages(sa.ageMin, sa.ageMax), ages(sb.ageMin, sb.ageMax));
  field("Language", sa.language, sb.language);
  field("Reading direction", sa.readingDirection === "rtl" ? "right to left" : "left to right", sb.readingDirection === "rtl" ? "right to left" : "left to right");
  field("Accent colour", sa.accentColor, sb.accentColor);
  const size = (x: typeof sa) => (x.pageWidthMm && x.pageHeightMm ? `${x.pageWidthMm} × ${x.pageHeightMm} mm` : "not set");
  field("Page size", size(sa), size(sb));
  if ([...sa.tags].sort().join("|") !== [...sb.tags].sort().join("|")) out.push(`Tags: ${list(sa.tags)} → ${list(sb.tags)}`);

  // Characters (the people, not their ages) and their ages.
  const ca = new Map(a.characters.map((c) => [c.id, c])), cb = new Map(b.characters.map((c) => [c.id, c]));
  const who = (c: Snapshot["characters"][number], m: Map<string, Snapshot["characters"][number]>) => (c.parentId ? `${m.get(c.parentId)?.name ?? "?"}: ${c.name}` : c.name);
  for (const c of b.characters) if (!ca.has(c.id)) out.push(`${c.parentId ? "Age added" : "Character added"}: ${who(c, cb)}`);
  for (const c of a.characters) if (!cb.has(c.id)) out.push(`${c.parentId ? "Age removed" : "Character removed"}: ${who(c, ca)}`);
  for (const c of b.characters) {
    const o = ca.get(c.id);
    if (!o) continue;
    if (o.name !== c.name) out.push(`${c.parentId ? "Age" : "Character"} renamed ${q(o.name)} → ${q(c.name)}`);
    if (o.tag !== c.tag) out.push(`${c.name}: tag {${o.tag}} → {${c.tag}}`);
    if ((o.role ?? "secondary") !== (c.role ?? "secondary") && !c.parentId) out.push(`${c.name}: ${o.role ?? "secondary"} → ${c.role ?? "secondary"} character`);
    if (!c.parentId) {
      if ((o.gender ?? "") !== (c.gender ?? "")) out.push(`${c.name}: drawn as ${o.gender ?? "not set"} → ${c.gender ?? "not set"}`);
      const g = (x: string[]) => [...x].sort().join(" or ");
      if (g(o.allowedGenders) !== g(c.allowedGenders)) out.push(`${c.name}: orders may pick ${g(o.allowedGenders)} → ${g(c.allowedGenders)}`);
      if (o.nameMaxLength !== c.nameMaxLength) out.push(`${c.name}: name limit ${o.nameMaxLength ?? "none"} → ${c.nameMaxLength ?? "none"}`);
      if ((o.personalise ?? "") !== (c.personalise ?? "")) out.push(`${c.name}: personalise ${o.personalise ?? "by role"} → ${c.personalise ?? "by role"}`);
    }
    if (o.ageYears !== c.ageYears) out.push(`${who(c, cb)}: age ${o.ageYears ?? "not set"} → ${c.ageYears ?? "not set"}`);
  }
  return out;
}

function pageChanges(a: Side, b: Side, pa: Snapshot["pages"][number], pb: Snapshot["pages"][number]): string[] {
  const out: string[] = [];
  if (pa.number !== pb.number) out.push(`Moved from page ${pa.number} to page ${pb.number}`);
  if (pa.width !== pb.width || pa.height !== pb.height) out.push(`New image, ${pa.width}×${pa.height} → ${pb.width}×${pb.height}`);
  else if (a.pageHash[pa.id] && b.pageHash[pb.id] && a.pageHash[pa.id] !== b.pageHash[pb.id]) out.push("New image, same size");
  if (pa.layout !== pb.layout) out.push(pb.layout === "spread" ? "Now a spread across two pages" : pb.layout === "cover" ? "Now the cover" : "Now a single page");
  if (pa.noCharacters !== pb.noCharacters) out.push(pb.noCharacters ? "Marked as having no one to swap" : "No longer marked as having no one to swap");

  const name = (s: Snapshot, z: Snapshot["zones"][number]) => s.characters.find((c) => c.id === z.characterId)?.name ?? `{${z.slotKey}}`;
  const za = a.snapshot.zones.filter((z) => z.pageId === pa.id), zb = b.snapshot.zones.filter((z) => z.pageId === pb.id);
  const ida = new Map(za.map((z) => [z.id, z]));
  for (const z of zb) {
    const o = ida.get(z.id);
    if (!o) { out.push(`Zone added: ${name(b.snapshot, z)} at ${z.grid}`); continue; }
    if (o.characterId !== z.characterId || o.slotKey !== z.slotKey) out.push(`Zone at ${z.grid} now shows ${name(b.snapshot, z)} (was ${name(a.snapshot, o)})`);
    if (o.rect.x !== z.rect.x || o.rect.y !== z.rect.y || o.rect.w !== z.rect.w || o.rect.h !== z.rect.h) out.push(`Zone for ${name(b.snapshot, z)} redrawn, ${o.grid} → ${z.grid}`);
    if ((o.anchor ?? "") !== (z.anchor ?? "")) out.push(`Zone for ${name(b.snapshot, z)}: anchor ${o.anchor ? q(o.anchor) : "none"} → ${z.anchor ? q(z.anchor) : "none"}`);
    const feats = (["face", "hair", "neck", "ears"] as const).filter((f) => o.visibleFeatures[f] !== z.visibleFeatures[f]);
    if (feats.length) out.push(`Zone for ${name(b.snapshot, z)}: ${feats.map((f) => `${f} ${z.visibleFeatures[f] ? "shown" : "hidden"}`).join(", ")}`);
    if ((o.newWordsTemplate ?? "") !== (z.newWordsTemplate ?? "")) out.push(`Zone for ${name(b.snapshot, z)}: art words changed`);
  }
  const idb = new Set(zb.map((z) => z.id));
  for (const o of za) if (!idb.has(o.id)) out.push(`Zone removed: ${name(a.snapshot, o)} at ${o.grid}`);

  const ta = a.snapshot.texts.filter((t) => t.pageId === pa.id), tb = b.snapshot.texts.filter((t) => t.pageId === pb.id);
  const tida = new Map(ta.map((t) => [t.id, t]));
  for (const t of tb) {
    const o = tida.get(t.id);
    if (!o) { out.push(`Text added (${t.style}): ${q(t.text)}`); continue; }
    if (o.text !== t.text) out.push(`Text changed: ${q(o.text)} → ${q(t.text)}`);
    if ((o.textAr ?? "") !== (t.textAr ?? "")) out.push(t.textAr ? (o.textAr ? "Arabic text changed" : "Arabic text added") : "Arabic text removed");
    if (o.style !== t.style) out.push(`Text style ${o.style} → ${t.style}`);
    const at = (b: typeof t.box) => (b ? `${b.x},${b.y},${b.w},${b.h}` : "");
    if (at(o.box) !== at(t.box)) out.push(!t.box ? `Text ${q(t.text)} taken off the page` : o.box ? `Text ${q(t.text)} moved` : `Text ${q(t.text)} placed on the page`);
  }
  const tidb = new Set(tb.map((t) => t.id));
  for (const o of ta) if (!tidb.has(o.id)) out.push(`Text removed: ${q(o.text)}`);
  return out;
}

export function compareSnapshots(a: Side, b: Side): Comparison {
  const side = (s: Side, p: Snapshot["pages"][number]): PageSide => ({ number: p.number, url: s.pageUrl(p.image), width: p.width, height: p.height });
  const pa = new Map(a.snapshot.pages.map((p) => [p.id, p]));
  const pb = new Map(b.snapshot.pages.map((p) => [p.id, p]));
  const pages: PageDiff[] = [];
  // In b's reading order, with a's removed pages slotted in after the page they followed.
  for (const p of b.snapshot.pages) {
    const o = pa.get(p.id);
    if (!o) { pages.push({ pageId: p.id, status: "added", a: null, b: side(b, p), changes: ["New page"] }); continue; }
    const changes = pageChanges(a, b, o, p);
    pages.push({ pageId: p.id, status: changes.length ? "changed" : "same", a: side(a, o), b: side(b, p), changes });
  }
  for (const o of a.snapshot.pages) {
    if (pb.has(o.id)) continue;
    const prev = a.snapshot.pages.filter((x) => x.number < o.number && pb.has(x.id)).at(-1);
    let at = prev ? pages.findIndex((d) => d.pageId === prev.id) + 1 : 0;
    while (pages[at]?.status === "removed") at++;
    pages.splice(at, 0, { pageId: o.id, status: "removed", a: side(a, o), b: null, changes: ["Page removed"] });
  }
  const counts = { same: 0, changed: 0, added: 0, removed: 0 };
  for (const d of pages) counts[d.status]++;
  return { a: a.label, b: b.label, story: storyChanges(a.snapshot, b.snapshot), pages, counts };
}
