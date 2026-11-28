import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { isPersonZone } from "../db/enums";
import { castMembers, headDetections, instances, scenes, stories, storyPages, storyTexts } from "../db/schema";
import { StoriesSchema, type TextLook, type TextStyle } from "../settings/schema";
import { brokenSpreads, fitLayout, middleOf, shapeOf, storyPageSize, textPlacement, type Layout } from "./book";
import { StorySettingsSchema } from "./schema";
import { longestNameFor, personaliseOf, previewGender, renamable } from "./characters";
import type { Measure } from "./text-fit";
import { fitStyled, lookOf, pxPerMm } from "./text-style";
import { findNames, renderTokens, tokenProblems, usesSlot, type Gender, type SlotValue } from "./tokens";

/**
 * Can this story be published? Every page must be mapped, and the story needs a main character.
 * A page is mapped when every character on it has a zone:
 *  - detected stories: no head is left untagged (or ignored) in Cast, and every tagged head has a zone;
 *  - otherwise: the page has at least one zone, or the author marked it as having no characters.
 */

export type Problem = { code: "no-name" | "no-pages" | "no-main" | "unmapped" | "unlinked-zone" | "bad-token"; message: string; page?: number };
export type PageMapping = {
  pageId: string; number: number; mapped: boolean; zones: number; reason: string | null;
  layout: Layout;
  /** False when the picture is off the page (or spread) shape by more than the tolerance; null with no page size yet. */
  fitsPage: boolean | null;
};
export type PublishCheck = { ok: boolean; problems: Problem[]; warnings: string[]; pages: PageMapping[] };

/** The text styles and a way to read their font files, for fitting every text to its box. */
export type TextCheck = { styles: TextStyle[]; fonts: (file: string) => Promise<{ measure: Measure; missing: (text: string) => string[] } | null> };

export async function publishCheck(db: Db, storyId: string, book: { shapeTolerance: number; gutterMm: number; textSafeMm?: number; longestName?: string } = StoriesSchema.parse({}), text?: TextCheck): Promise<PublishCheck> {
  const { shapeTolerance, gutterMm } = book;
  const textSafeMm = book.textSafeMm ?? StoriesSchema.parse({}).textSafeMm;
  const [story] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) throw new Error(`Story ${storyId} not found`);
  const pages = await db.select().from(storyPages).where(eq(storyPages.storyId, storyId)).orderBy(storyPages.number);
  const cast = await db.select().from(castMembers).where(eq(castMembers.storyId, storyId));
  const working = pages.length ? await db.select().from(scenes).where(and(inArray(scenes.storyPageId, pages.map((p) => p.id)), isNull(scenes.storyVersionId))) : [];
  const zones = working.length ? await db.select().from(instances).where(inArray(instances.sceneId, working.map((s) => s.id))) : [];
  const heads = story.detectedAt ? await db.select().from(headDetections).where(eq(headDetections.storyId, storyId)) : [];

  const problems: Problem[] = [];
  const warnings: string[] = [];
  const size = storyPageSize(StorySettingsSchema.parse(story.settings ?? {}));
  if (!story.name.trim()) problems.push({ code: "no-name", message: "Give the story a name." });
  if (!pages.length) problems.push({ code: "no-pages", message: "Add the page images." });
  if (!cast.some((c) => !c.parentId && c.role === "main")) problems.push({ code: "no-main", message: "Choose the main character: the child each order is made for." });
  if (!story.detectedAt && pages.length) warnings.push("Heads were never detected, so mapping relies on the zones drawn by hand.");

  const tags = new Set(cast.map((c) => c.tag));
  const mapping: PageMapping[] = pages.map((p) => {
    const scene = working.find((s) => s.storyPageId === p.id);
    const mine = scene ? zones.filter((z) => z.sceneId === scene.id) : [];
    const charZones = mine.filter((z) => isPersonZone(z.kind)).length;
    for (const z of mine) {
      if (isPersonZone(z.kind) && !z.castId && !tags.has(z.slotKey)) problems.push({ code: "unlinked-zone", page: p.number, message: `Page ${p.number}: a zone is not linked to a character.` });
    }
    let reason: string | null = null;
    if (story.detectedAt) {
      const onPage = heads.filter((h) => h.pageId === p.id && !h.ignored);
      const untagged = onPage.filter((h) => !h.castId).length;
      const tagged = onPage.length - untagged;
      if (untagged) reason = `${untagged} ${untagged === 1 ? "head is" : "heads are"} not tagged in Cast`;
      else if (charZones < tagged) reason = `${tagged - charZones} tagged ${tagged - charZones === 1 ? "head has" : "heads have"} no zone yet`;
    } else if (!p.noCharacters && mine.length === 0) {
      reason = "No zones yet: map the characters, or mark the page as having none";
    }
    if (reason) problems.push({ code: "unmapped", page: p.number, message: `Page ${p.number}: ${reason}.` });
    const fitsPage = size ? Math.abs(p.width / p.height / shapeOf(size, p.layout) - 1) <= shapeTolerance : null;
    return { pageId: p.id, number: p.number, mapped: !reason, zones: mine.length, reason, layout: p.layout, fitsPage };
  });

  // The book: a page size, pictures in the page's shape, and spreads on facing pages.
  if (pages.length && !size) warnings.push("Choose the book's page size, so spreads are split at the fold.");
  if (size) {
    for (const m of mapping) {
      if (m.fitsPage !== false) continue;
      const p = pages.find((x) => x.id === m.pageId)!;
      const other = fitLayout(p.width, p.height, size, shapeTolerance);
      if (p.layout === "cover") { warnings.push(`The cover is not the shape of the back and front covers${size.spineMm ? ` with a ${size.spineMm} mm spine` : ""}, so print would crop its edges; crop it to the cover shape.`); continue; }
      warnings.push(`Page ${p.number} is not the shape of ${p.layout === "spread" ? "a spread" : "a page"}${other.fits && other.layout !== p.layout ? `; it looks like ${other.layout === "spread" ? "a spread" : "a single page"}` : ", so print would crop its edges; crop it to the page shape"}.`);
    }
    // A face in the gutter disappears into the binding. Detected heads (not ignored) are checked by their box.
    for (const p of pages) {
      if (p.layout !== "spread" || !gutterMm) continue;
      const half = (gutterMm / (2 * size.widthMm)) * p.width / 2, fold = p.width / 2;
      const inFold = heads.filter((h) => h.pageId === p.id && !h.ignored && h.box[0] < fold + half && h.box[2] > fold - half).length;
      if (inFold) warnings.push(`Page ${p.number}: ${inFold === 1 ? "a face sits" : `${inFold} faces sit`} in the fold, where the binding hides ${inFold === 1 ? "it" : "them"}.`);
    }
    // The spine wraps round the book's back: a face on it is folded.
    for (const p of pages) {
      const m = p.layout === "cover" ? middleOf(p, size) : null;
      if (!m || m.x1 <= m.x0) continue;
      const on = heads.filter((h) => h.pageId === p.id && !h.ignored && h.box[0] < m.x1 && h.box[2] > m.x0).length;
      if (on) warnings.push(`The cover: ${on === 1 ? "a face sits" : `${on} faces sit`} on the spine, where the cover folds.`);
    }
    for (const b of brokenSpreads(pages)) warnings.push(`Page ${b.number} is a spread but falls on book pages ${b.bookPages[0]}–${b.bookPages[1]}, across a page turn. Add or remove a single page before it.`);
  }
  if (pages.length && !pages.some((p) => p.layout === "cover")) warnings.push("The book has no cover yet. If the first picture holds the back and front covers, make it the cover in the Pages step.");
  // Story text and art words: every token must name a character of this story (an age points back to its
  // character), and a gendered word needs the form for each gender orders may pick.
  const texts = await db.select().from(storyTexts).where(eq(storyTexts.storyId, storyId));
  const people = cast.filter((c) => !c.parentId);
  const slotTags = people.map((c) => c.tag);
  const rules = {
    ages: Object.fromEntries(cast.filter((c) => c.parentId).map((a) => [a.tag, people.find((p) => p.id === a.parentId)?.tag ?? a.tag])),
    allowed: Object.fromEntries(people.map((c) => [c.tag, c.allowedGenders])),
  };
  const numberOf = (pageId: string | null | undefined) => pages.find((p) => p.id === pageId)?.number;
  for (const t of texts) {
    const n = numberOf(t.pageId);
    for (const pr of [...tokenProblems(t.text, slotTags, rules), ...tokenProblems(t.textAr ?? "", slotTags, rules)]) problems.push({ code: "bad-token", page: n, message: `Page ${n} text: ${pr.message}.` });
  }
  for (const z of zones) {
    if (!z.newWordsTemplate) continue;
    const n = numberOf(working.find((s) => s.id === z.sceneId)?.storyPageId);
    for (const pr of tokenProblems(z.newWordsTemplate, slotTags, rules)) problems.push({ code: "bad-token", page: n, message: `Page ${n} art words: ${pr.message}.` });
  }
  if (pages.length && !texts.length) warnings.push("The story has no text yet.");

  // Where the text sits: every text on its page, clear of the fold and inside the safe margin.
  const unplaced = new Set<number>();
  for (const t of texts) {
    const p = pages.find((x) => x.id === t.pageId);
    if (!p || !(t.text.trim() || t.textAr?.trim())) continue;
    if (!t.box) { unplaced.add(p.number); continue; }
    const at = textPlacement(t.box, p, size, textSafeMm);
    const words = t.text.trim().length > 30 ? `${t.text.trim().slice(0, 30)}…` : t.text.trim();
    if (at.crossesFold) warnings.push(p.layout === "cover" ? `The cover: the text “${words}” runs across the spine, so it wraps round the book's back.` : `Page ${p.number}: the text “${words}” runs across the fold, so the binding cuts it in two.`);
    else if (at.outsideSafe) warnings.push(`${placeOf(p)}: the text “${words}” is closer than ${textSafeMm} mm to the trim${p.layout === "spread" ? " or the fold" : p.layout === "cover" ? " or the spine" : ""}.`);
  }
  if (unplaced.size) { const l = [...unplaced].sort((a, b) => a - b); warnings.push(`Text not placed on the page yet: ${l.length === 1 ? "page" : "pages"} ${l.join(", ")}.`); }
  if (text && size) warnings.push(...(await fitWarnings(texts, pages, people, size, text, book.longestName ?? StoriesSchema.parse({}).longestName)));

  // A character's name left as plain words would not change with the child, unless the author said it is someone else.
  // A character never personalised keeps their name, so plain words are right for them.
  const named = renamable(people);
  const plain = new Map<string, Set<number>>();
  for (const t of texts) {
    for (const h of [...findNames(t.text, named, t.plainNames), ...findNames(t.textAr ?? "", named, t.plainNames)]) {
      const key = `${h.name}\u0000${h.tag}`;
      if (!plain.has(key)) plain.set(key, new Set());
      plain.get(key)!.add(numberOf(t.pageId) ?? 0);
    }
  }
  for (const [key, on] of plain) {
    const [name, tag] = key.split("\u0000");
    const list = [...on].sort((x, y) => x - y);
    warnings.push(`${name} is written as plain words on ${list.length === 1 ? "page" : "pages"} ${list.join(", ")}, so it will not change with the child. Make it {${tag}}, or mark it as someone else.`);
  }
  // How the text reads when an order leaves a character as drawn.
  for (const c of people) if (!c.gender && personaliseOf(c.role ?? null, c.personalise) !== "required") warnings.push(`${c.name}: say whether the character is drawn as a boy or a girl, so the text reads right when an order keeps them as drawn.`);
  return { ok: problems.length === 0, problems, warnings, pages: mapping };
}

/** How a warning names a picture: the cover, or its page number in the Pages step. */
const placeOf = (p: { number: number; layout: Layout }) => (p.layout === "cover" ? "The cover" : `Page ${p.number}`);

type Person = { tag: string; name: string; gender: Gender | null; allowedGenders: Gender[]; nameMaxLength: number | null };
const quote = (t: string) => (t.trim().length > 30 ? `${t.trim().slice(0, 30)}…` : t.trim());
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * Every placed text set in its style's font at the book's size: with the names as drawn, and with the longest-name
 * test in each gender orders may pick. A text that does not fit even at its style's smallest size is flagged, with
 * how many letters of a name still fit, so the box, the words or a name limit can be changed.
 */
async function fitWarnings(
  texts: { pageId: string | null; style: string; text: string; textAr: string | null; box: { x: number; y: number; w: number; h: number } | null; look?: TextLook | null }[],
  pages: { id: string; number: number; width: number; layout: Layout }[],
  people: Person[], size: { widthMm: number; heightMm: number }, check: TextCheck, longestName: string,
): Promise<string[]> {
  const out: string[] = [];
  const noFont = new Set<string>(), unknown = new Set<string>();
  // Fonts named by a designer's PDF that are not uploaded yet, and how many texts use each.
  const toUpload = new Map<string, number>();
  const fonts = new Map<string, Awaited<ReturnType<TextCheck["fonts"]>>>();
  const metricsOf = async (file: string) => { if (!fonts.has(file)) fonts.set(file, await check.fonts(file)); return fonts.get(file)!; };
  const drawn: Record<string, SlotValue> = Object.fromEntries(people.map((c) => [c.tag, { name: c.name, gender: previewGender(c) }]));
  // A name of `n` letters from the longest-name test (never past a character's own limit), in one gender.
  const named = (n: number, g: Gender): Record<string, SlotValue> =>
    Object.fromEntries(people.map((c) => [c.tag, { name: longestNameFor(longestName.slice(0, n), c), gender: c.allowedGenders.includes(g) ? g : previewGender(c) }]));
  const genders = [...new Set(people.flatMap((c) => c.allowedGenders))] as Gender[];

  for (const t of texts) {
    const p = pages.find((x) => x.id === t.pageId);
    if (!p || !t.box) continue;
    const style = lookOf(check.styles, t);
    if (!check.styles.some((s) => s.name === t.style)) unknown.add(t.style);
    if (!style.font && t.look?.fontName) { toUpload.set(t.look.fontName, (toUpload.get(t.look.fontName) ?? 0) + 1); continue; }
    if (!style.font) { noFont.add(style.name); continue; }
    const font = await metricsOf(style.font);
    if (!font) { out.push(t.look?.font ? `The font file for ${t.look.fontName ?? "a text"} from the designer's PDF is missing. Upload it again in Settings, Text styles.` : `The font file of the text style “${style.name}” is missing. Upload it again in Settings, Text styles.`); noFont.add(style.name); continue; }
    const perMm = pxPerMm(p, size);
    for (const words of [t.text, t.textAr ?? ""].filter((w) => w.trim())) {
      const gone = font.missing(renderTokens(words, drawn));
      if (gone.length) out.push(`${placeOf(p)}: the font of “${style.name}” has no letters for ${gone.slice(0, 6).join(" ")} in “${quote(words)}”.`);
      const fits = (slots: Record<string, SlotValue>) => !fitStyled(renderTokens(words, slots), t.box!, style, font.measure, perMm).overflow;
      if (!fits(drawn)) {
        out.push(`${placeOf(p)}: the text “${quote(words)}” does not fit its box in ${style.name}, even at ${style.minShrinkPct}% of its size. Make the box bigger or the text shorter.`);
        continue;
      }
      const inText = people.filter((c) => usesSlot(words, c.tag));
      if (!inText.length) continue;
      const fitsAt = (n: number) => genders.every((g) => fits(named(n, g)));
      if (fitsAt(longestName.length)) continue;
      // The longest name that still fits, letter by letter: fitting only gets harder as a name grows.
      let lo = 0, hi = longestName.length;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (fitsAt(mid)) lo = mid; else hi = mid; }
      const longer = inText.filter((c) => !c.nameMaxLength || c.nameMaxLength > lo);
      out.push(`${placeOf(p)}: with a ${longestName.length}-letter name (${longestName}) the text “${quote(words)}” does not fit its box, even at ${style.minShrinkPct}% of ${style.name}'s size. ${lo ? `Names up to ${lo} letters fit: make the box bigger or the text shorter, or give ${list(longer.map((c) => c.name))} a name limit of ${lo}.` : "Make the box bigger or the text shorter."}`);
    }
  }
  for (const [name, n] of toUpload) out.push(`The font ${name} from the designer's PDF is not uploaded yet, so ${n === 1 ? "its text is" : `its ${n} texts are`} set in the app's sans and not checked against ${n === 1 ? "its box" : "their boxes"}. Upload the font file in Settings, Text styles.`);
  for (const n of unknown) out.push(`The text style “${n}” is no longer in Settings, so its text is set as “${check.styles[0]!.name}”. Pick a style for it again.`);
  if (noFont.size) out.push(`${noFont.size === 1 ? "The text style" : "The text styles"} ${list([...noFont].map((n) => `“${n}”`))} ${noFont.size === 1 ? "has" : "have"} no font file yet, so ${noFont.size === 1 ? "its" : "their"} text is not checked against its box. Choose a font in Settings, Text styles.`);
  return out;
}
