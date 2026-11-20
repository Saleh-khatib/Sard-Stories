import { and, eq, inArray, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { Db } from "../db/client";
import { headDetections, instances, sceneRenders, scenes, stories, storyPages, storyTexts } from "../db/schema";
import { STORAGE_ROOT } from "../orders/service";
import { ValidationError, scenesRoot } from "../server/scenes";
import { clampBox, cropToShape, cutBox, fitLayout, guessPageSize, parsePageSize, scaleBox, storyPageSize, type Box, type Layout, type PageSize } from "./book";
import { StorySettingsSchema } from "./schema";
import { TextLookSchema, type TextLook } from "../settings/schema";
import { touchDraft, type Ctx } from "./versions";

/**
 * What the wizard edits besides settings: the pages (add, reorder, replace, delete, "no characters") and the
 * story text. Every change marks the story as edited, so a published story starts its next draft.
 */

const rid = () => randomBytes(4).toString("hex");
const pagesDir = (root: string | undefined, storyId: string) => join(root ?? STORAGE_ROOT, "stories", storyId, "pages");

async function pngSize(data: Buffer, label: string): Promise<{ width: number; height: number }> {
  let meta;
  try { meta = await sharp(data).metadata(); } catch { throw new ValidationError(`${label} is not a readable image`, 400); }
  if (meta.format !== "png") throw new ValidationError(`${label} must be a lossless PNG (no JPEG or WebP)`, 400);
  if (!meta.width || !meta.height) throw new ValidationError(`Could not read the size of ${label}`, 400);
  return { width: meta.width, height: meta.height };
}

async function pagesOf(db: Db, storyId: string) {
  return db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(storyPages.number);
}

/** Move each placed text box on a page when its picture changes: a new place, and maybe a new page. */
async function moveBoxes(db: Db, pageId: string, to: (b: Box) => { pageId: string; box: Box }) {
  for (const t of await db.select().from(storyTexts).where(eq(storyTexts.pageId, pageId))) {
    if (!t.box) continue;
    const n = to(t.box);
    await db.update(storyTexts).set({ pageId: n.pageId, box: n.box }).where(eq(storyTexts.id, t.id));
  }
}

async function page(db: Db, storyId: string, pageId: string) {
  const [p] = await db.select().from(storyPages).where(and(eq(storyPages.id, pageId), eq(storyPages.storyId, storyId))).limit(1);
  if (!p) throw new ValidationError("Page not found", 404);
  return p;
}

/** Remove the working scene of a page and its zones (zones with render history stay, history is never deleted). */
async function dropZones(ctx: Ctx, pageId: string) {
  const working = await ctx.db.select().from(scenes).where(and(eq(scenes.storyPageId, pageId), isNull(scenes.storyVersionId)));
  for (const sc of working) {
    let kept = false;
    for (const inst of await ctx.db.select().from(instances).where(eq(instances.sceneId, sc.id))) {
      const used = await ctx.db.select({ id: sceneRenders.id }).from(sceneRenders).where(eq(sceneRenders.instanceId, inst.id)).limit(1);
      if (used.length) kept = true; else await ctx.db.delete(instances).where(eq(instances.id, inst.id));
    }
    if (kept) await ctx.db.update(scenes).set({ storyPageId: null }).where(eq(scenes.id, sc.id));
    else { await ctx.db.delete(scenes).where(eq(scenes.id, sc.id)); await rm(join(scenesRoot(ctx.root), sc.id), { recursive: true, force: true }); }
  }
}

async function renumber(db: Db, storyId: string, order?: string[]) {
  const pages = await pagesOf(db, storyId);
  const ids = order ?? pages.map((p) => p.id);
  for (const [i, id] of ids.entries()) await db.update(storyPages).set({ number: i + 1 }).where(eq(storyPages.id, id));
}

async function storySettings(db: Db, storyId: string) {
  const [s] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!s) throw new ValidationError("Story not found", 404);
  return StorySettingsSchema.parse(s.settings ?? {});
}

/**
 * The story's page size, choosing one from Settings by the pictures' shapes when none is set yet. Null when
 * no listed size fits any picture: the author picks it.
 */
async function ensurePageSize(ctx: Ctx, storyId: string, images: { width: number; height: number }[]): Promise<PageSize | null> {
  const set = await storySettings(ctx.db, storyId);
  const have = storyPageSize(set);
  if (have) return have;
  const sizes = ctx.settings.stories.pageSizes.map(parsePageSize).filter((x): x is PageSize => !!x);
  const guess = guessPageSize(images, sizes, ctx.settings.stories.shapeTolerance);
  if (guess) await ctx.db.update(stories).set({ settings: { ...set, pageWidthMm: guess.widthMm, pageHeightMm: guess.heightMm } }).where(eq(stories.id, storyId));
  return guess;
}

const layoutFor = (ctx: Ctx, size: PageSize | null, w: number, h: number): Layout => (size ? fitLayout(w, h, size, ctx.settings.stories.shapeTolerance).layout : "single");
/** A new shape is detected again as a single page or a spread; the cover stays the cover (the author chose it). */
const relayout = (ctx: Ctx, size: PageSize | null, p: { layout: Layout; width: number; height: number }): Layout => (p.layout === "cover" ? "cover" : layoutFor(ctx, size, p.width, p.height));

/** Add pages at the end, in the order given. Originals are stored byte for byte; each is detected as a single page or a spread. */
export async function addPages(ctx: Ctx, storyId: string, files: { name: string; data: Buffer }[]) {
  if (!files.length) throw new ValidationError("Choose at least one page image", 400);
  const sizes = await Promise.all(files.map((f) => pngSize(f.data, f.name)));
  const size = await ensurePageSize(ctx, storyId, [...(await pagesOf(ctx.db, storyId)), ...sizes]);
  const dir = pagesDir(ctx.root, storyId);
  await mkdir(dir, { recursive: true });
  let n = (await pagesOf(ctx.db, storyId)).length;
  const added = [];
  for (const [i, f] of files.entries()) {
    const id = `${storyId}-p${rid()}`;
    const imagePath = join(dir, `${id.slice(storyId.length + 1)}.png`);
    await writeFile(imagePath, f.data);
    const row = { id, storyId, number: ++n, imagePath, ...sizes[i]!, layout: layoutFor(ctx, size, sizes[i]!.width, sizes[i]!.height) };
    await ctx.db.insert(storyPages).values(row);
    added.push(row);
  }
  await touchDraft(ctx.db, storyId, ctx.actor);
  return added;
}

/** Put the pages in this order (every page id, once). */
export async function reorderPages(ctx: Ctx, storyId: string, order: string[]) {
  const pages = await pagesOf(ctx.db, storyId);
  const have = new Set(pages.map((p) => p.id));
  if (order.length !== pages.length || new Set(order).size !== order.length || order.some((id) => !have.has(id))) throw new ValidationError("The new order must list every page once", 400);
  const cover = pages.find((p) => p.layout === "cover");
  if (cover && order[0] !== cover.id) throw new ValidationError("The cover stays the first picture. Make another picture the cover instead, or set this one back to a spread.", 400);
  await renumber(ctx.db, storyId, order);
  await touchDraft(ctx.db, storyId, ctx.actor);
}

/**
 * Swap a page's image. Detected heads of the page are dropped (they belonged to the old image). Zones stay when the
 * new image is the same size, since the art usually only got sharper; a different size drops them.
 */
export async function replacePage(ctx: Ctx, storyId: string, pageId: string, data: Buffer) {
  const p = await page(ctx.db, storyId, pageId);
  const size = await pngSize(data, `The new image for page ${p.number}`);
  const sameSize = size.width === p.width && size.height === p.height;
  await ctx.db.delete(headDetections).where(eq(headDetections.pageId, pageId));
  if (!sameSize) await dropZones(ctx, pageId);
  else for (const sc of await ctx.db.select().from(scenes).where(and(eq(scenes.storyPageId, pageId), isNull(scenes.storyVersionId)))) await writeFile(sc.originalPath, data);
  // Version folders hold their own copies, so writing over the working file never touches a published version.
  await writeFile(p.imagePath, data);
  // A new shape may be a different layout; the same size keeps the author's choice.
  const layout = sameSize ? p.layout : relayout(ctx, storyPageSize(await storySettings(ctx.db, storyId)), { layout: p.layout, ...size });
  await ctx.db.update(storyPages).set({ ...size, layout }).where(eq(storyPages.id, pageId));
  if (!sameSize) await moveBoxes(ctx.db, pageId, (b) => ({ pageId, box: scaleBox(b, p, size) }));
  await touchDraft(ctx.db, storyId, ctx.actor);
  return { keptZones: sameSize };
}

/** Set the book's page size. Every page's layout is detected again for the new shape. */
export async function setPageSize(ctx: Ctx, storyId: string, size: PageSize) {
  if (!(size.widthMm > 0 && size.heightMm > 0 && size.widthMm <= 2000 && size.heightMm <= 2000)) throw new ValidationError("The page size must be between 1 and 2000 mm each way", 400);
  const set = await storySettings(ctx.db, storyId);
  await ctx.db.update(stories).set({ settings: { ...set, pageWidthMm: size.widthMm, pageHeightMm: size.heightMm } }).where(eq(stories.id, storyId));
  const pages = await pagesOf(ctx.db, storyId);
  for (const p of pages) await ctx.db.update(storyPages).set({ layout: relayout(ctx, size, p) }).where(eq(storyPages.id, p.id));
  await touchDraft(ctx.db, storyId, ctx.actor);
}

/**
 * The author's call on one picture: a single page, a spread across two, or the cover. A book has one cover and it
 * comes first, so making a picture the cover moves it to the front and turns a cover it replaces into a spread.
 */
export async function setLayout(ctx: Ctx, storyId: string, pageId: string, layout: Layout) {
  if (layout !== "single" && layout !== "spread" && layout !== "cover") throw new ValidationError("A page is a single page, a spread or the cover", 400);
  await page(ctx.db, storyId, pageId);
  if (layout === "cover") {
    const pages = await pagesOf(ctx.db, storyId);
    for (const p of pages) if (p.layout === "cover" && p.id !== pageId) await ctx.db.update(storyPages).set({ layout: "spread" }).where(eq(storyPages.id, p.id));
    await renumber(ctx.db, storyId, [pageId, ...pages.map((p) => p.id).filter((id) => id !== pageId)]);
  }
  await ctx.db.update(storyPages).set({ layout }).where(eq(storyPages.id, pageId));
  await touchDraft(ctx.db, storyId, ctx.actor);
}

/** The cover's spine width and which half of the cover picture is the front. */
export async function setCover(ctx: Ctx, storyId: string, patch: { spineMm?: number; coverFront?: "left" | "right" | null }) {
  const set = await storySettings(ctx.db, storyId);
  const next = StorySettingsSchema.safeParse({ ...set, ...patch });
  if (!next.success) throw new ValidationError("The spine is 0 to 200 mm, and the front is the left or the right half", 400);
  await ctx.db.update(stories).set({ settings: next.data }).where(eq(stories.id, storyId));
  await touchDraft(ctx.db, storyId, ctx.actor);
}

/**
 * Cut a page into its left and right halves, as two single pages in reading order (right half first in a
 * right-to-left story). For a sheet holding two separate pictures. The page keeps its text on the first half;
 * its zones and detected heads are dropped, since they were drawn on the whole sheet.
 */
export async function splitPage(ctx: Ctx, storyId: string, pageId: string) {
  const p = await page(ctx.db, storyId, pageId);
  if (p.layout === "cover") throw new ValidationError("The cover is not split: its halves are the back and the front. Set it back to a spread first.", 400);
  if (p.width < 2) throw new ValidationError("This page is too narrow to split", 400);
  const rtl = (await storySettings(ctx.db, storyId)).readingDirection === "rtl";
  const half = Math.floor(p.width / 2);
  const left = { left: 0, top: 0, width: half, height: p.height }, right = { left: half, top: 0, width: p.width - half, height: p.height };
  const [first, second] = rtl ? [right, left] : [left, right];
  // Read into memory first: libvips caches by file name, and the file is written over below.
  const src = await readFile(p.imagePath);
  const cut = (r: typeof left) => sharp(src).extract(r).png({ compressionLevel: 9 }).toBuffer();
  const [a, b] = await Promise.all([cut(first), cut(second)]);

  await ctx.db.delete(headDetections).where(eq(headDetections.pageId, pageId));
  await dropZones(ctx, pageId);
  await writeFile(p.imagePath, a);
  await ctx.db.update(storyPages).set({ width: first.width, height: p.height, layout: "single" }).where(eq(storyPages.id, pageId));
  const id = `${storyId}-p${rid()}`;
  const imagePath = join(pagesDir(ctx.root, storyId), `${id.slice(storyId.length + 1)}.png`);
  await writeFile(imagePath, b);
  const order = (await pagesOf(ctx.db, storyId)).map((x) => x.id);
  order.splice(order.indexOf(pageId) + 1, 0, id);
  await ctx.db.insert(storyPages).values({ id, storyId, number: order.length, imagePath, width: second.width, height: p.height, layout: "single", noCharacters: p.noCharacters });
  await renumber(ctx.db, storyId, order);
  // Text goes with the half its box is on (by its centre); text not placed yet stays on the first page.
  await moveBoxes(ctx.db, pageId, (b) => {
    const r = b.x + b.w / 2 < half ? left : right;
    return { pageId: r === first ? pageId : id, box: cutBox(b, r) };
  });
  await touchDraft(ctx.db, storyId, ctx.actor);
  return { pages: [pageId, id] };
}

/**
 * Trim a picture to the exact shape of its layout (centred, lossless), so print does not crop it unevenly. Zones
 * and detected heads are dropped when the size changes, as with a new image.
 */
export async function cropPage(ctx: Ctx, storyId: string, pageId: string) {
  const p = await page(ctx.db, storyId, pageId);
  const size = storyPageSize(await storySettings(ctx.db, storyId));
  if (!size) throw new ValidationError("Choose the book's page size first", 400);
  const r = cropToShape(p.width, p.height, size, p.layout);
  if (r.width === p.width && r.height === p.height) return { width: p.width, height: p.height, keptZones: true };
  const data = await sharp(await readFile(p.imagePath)).extract(r).png({ compressionLevel: 9 }).toBuffer();
  await ctx.db.delete(headDetections).where(eq(headDetections.pageId, pageId));
  await dropZones(ctx, pageId);
  await writeFile(p.imagePath, data);
  await ctx.db.update(storyPages).set({ width: r.width, height: r.height }).where(eq(storyPages.id, pageId));
  await moveBoxes(ctx.db, pageId, (b) => ({ pageId, box: cutBox(b, r) }));
  await touchDraft(ctx.db, storyId, ctx.actor);
  return { width: r.width, height: r.height, keptZones: false };
}

export async function deletePage(ctx: Ctx, storyId: string, pageId: string) {
  await page(ctx.db, storyId, pageId);
  await ctx.db.delete(storyTexts).where(eq(storyTexts.pageId, pageId));
  await ctx.db.delete(headDetections).where(eq(headDetections.pageId, pageId));
  await dropZones(ctx, pageId);
  await ctx.db.delete(storyPages).where(eq(storyPages.id, pageId));
  await renumber(ctx.db, storyId);
  await touchDraft(ctx.db, storyId, ctx.actor);
}

/** The author says the page has no one to swap (a text page), so it needs no zones. */
export async function setNoCharacters(ctx: Ctx, storyId: string, pageId: string, value: boolean) {
  await page(ctx.db, storyId, pageId);
  await ctx.db.update(storyPages).set({ noCharacters: value }).where(eq(storyPages.id, pageId));
  await touchDraft(ctx.db, storyId, ctx.actor);
}

export type TextBlock = typeof storyTexts.$inferSelect;

export async function listTexts(db: Db, storyId: string): Promise<TextBlock[]> {
  const pages = await pagesOf(db, storyId);
  const rows = await db.select().from(storyTexts).where(eq(storyTexts.storyId, storyId));
  const order = new Map(pages.map((p) => [p.id, p.number]));
  return rows.sort((a, b) => (order.get(a.pageId) ?? 0) - (order.get(b.pageId) ?? 0) || a.sortOrder - b.sortOrder);
}

/** Add a text block, or change one (with its id). */
export async function saveText(ctx: Ctx, storyId: string, t: { id?: string; pageId: string; style: string; text: string; textAr?: string | null; plainNames?: string[]; box?: Box | null; look?: TextLook | null }): Promise<TextBlock> {
  const pg = await page(ctx.db, storyId, t.pageId);
  if (!t.style.trim()) throw new ValidationError("Choose a text style", 400);
  const existing = t.id ? (await ctx.db.select().from(storyTexts).where(and(eq(storyTexts.id, t.id), eq(storyTexts.storyId, storyId))).limit(1))[0] : undefined;
  if (t.id && !existing) throw new ValidationError("Text block not found", 404);
  const onPage = await ctx.db.select({ id: storyTexts.id }).from(storyTexts).where(eq(storyTexts.pageId, t.pageId));
  const row = { storyId, pageId: t.pageId, style: t.style.trim(), text: t.text, textAr: t.textAr?.trim() ? t.textAr : null, sortOrder: existing?.sortOrder ?? onPage.length,
    plainNames: t.plainNames === undefined ? existing?.plainNames ?? [] : [...new Set(t.plainNames.map((n) => n.trim()).filter(Boolean))],
    box: t.box === undefined ? existing?.box ?? null : t.box && clampBox(t.box, pg.width, pg.height),
    look: t.look === undefined ? existing?.look ?? null : t.look && TextLookSchema.parse(t.look) };
  const id = existing?.id ?? `text-${rid()}`;
  await ctx.db.insert(storyTexts).values({ id, ...row }).onConflictDoUpdate({ target: storyTexts.id, set: row });
  await touchDraft(ctx.db, storyId, ctx.actor);
  return { id, ...row };
}

/**
 * Change the words of many texts at once (turning names and pronouns into tokens), each with the names and words
 * left as written. Each edit carries the words it was made from: if any text changed since, nothing is saved.
 */
export async function applyTextEdits(ctx: Ctx, storyId: string, edits: { id: string; from: string; text: string; plainNames: string[] }[]): Promise<number> {
  if (!edits.length) return 0;
  const ids = [...new Set(edits.map((e) => e.id))];
  if (ids.length !== edits.length) throw new ValidationError("Each text can be changed once per save", 400);
  const rows = await ctx.db.select({ id: storyTexts.id, text: storyTexts.text }).from(storyTexts).where(and(eq(storyTexts.storyId, storyId), inArray(storyTexts.id, ids)));
  if (rows.length !== ids.length) throw new ValidationError("Text block not found", 404);
  const now = new Map(rows.map((r) => [r.id, r.text]));
  const changed = edits.filter((e) => now.get(e.id) !== e.from).length;
  if (changed) throw new ValidationError(`${changed === 1 ? "A text was" : `${changed} texts were`} changed since the suggestions were made. Nothing was saved; look again.`, 409);
  await ctx.db.transaction(async (tx) => {
    for (const e of edits) await tx.update(storyTexts).set({ text: e.text, plainNames: [...new Set(e.plainNames.map((n) => n.trim()).filter(Boolean))] }).where(eq(storyTexts.id, e.id));
  });
  await touchDraft(ctx.db, storyId, ctx.actor);
  return edits.length;
}

/** Place a text block on its page (or take it off with null), leaving its words as they are. */
export async function placeText(ctx: Ctx, storyId: string, id: string, box: Box | null): Promise<Box | null> {
  const [t] = await ctx.db.select().from(storyTexts).where(and(eq(storyTexts.id, id), eq(storyTexts.storyId, storyId))).limit(1);
  if (!t) throw new ValidationError("Text block not found", 404);
  const pg = await page(ctx.db, storyId, t.pageId);
  const placed = box && clampBox(box, pg.width, pg.height);
  await ctx.db.update(storyTexts).set({ box: placed }).where(eq(storyTexts.id, id));
  await touchDraft(ctx.db, storyId, ctx.actor);
  return placed;
}

export async function deleteText(ctx: Ctx, storyId: string, id: string) {
  await ctx.db.delete(storyTexts).where(and(eq(storyTexts.id, id), eq(storyTexts.storyId, storyId)));
  await touchDraft(ctx.db, storyId, ctx.actor);
}

/**
 * Texts from a designer's PDF whose font was not uploaded yet take the uploaded file with the same PostScript
 * name. Returns how many texts now have their font.
 */
export async function linkTextFonts(db: Db, fonts: { file: string; postscript: string | null }[]): Promise<number> {
  const byName = new Map(fonts.filter((f) => f.postscript).map((f) => [f.postscript!, f.file]));
  let n = 0;
  for (const t of await db.select({ id: storyTexts.id, look: storyTexts.look }).from(storyTexts)) {
    const file = t.look?.fontName && !t.look.font ? byName.get(t.look.fontName) : undefined;
    if (!file) continue;
    await db.update(storyTexts).set({ look: { ...t.look!, font: file } }).where(eq(storyTexts.id, t.id));
    n++;
  }
  return n;
}

/** Text blocks for these pages (used when pages go away). */
export async function deleteTextsOn(db: Db, pageIds: string[]) {
  if (pageIds.length) await db.delete(storyTexts).where(inArray(storyTexts.pageId, pageIds));
}
