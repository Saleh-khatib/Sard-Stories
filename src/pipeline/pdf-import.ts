import type { PdfGlyph, PdfImage, PdfSheet, Pixels, Rect, RenderPlan } from "./pdf-read";

/**
 * Turns a designer's sheet into what the story needs: the art with no text on it, and each text box with its
 * words, font, size, colour, alignment, line height and glow.
 *
 * Canva draws a text with an effect (a glow) as three things: an invisible copy of the words (an Artifact), a
 * picture of the effect, then the words themselves. When the effect hides the letters (a title in a glow), the
 * words are tagged but invisible and the picture holds the letters. Old text a designer left under the art is
 * painted before the art covers it. This keeps the tagged words, reads the look from the effect picture, and
 * leaves the effect pictures and the hidden text out of the art and the text.
 */

export type ImportTuning = {
  /** Lines whose edges or baselines are this close (points) line up. */
  matchPt: number;
  /** Paragraphs closer than this many line heights, in the same look, join one text box. */
  boxGapLines: number;
  /** A sheet with no pictures (shapes and colour only) is drawn at this resolution. */
  vectorDpi: number;
};

export type TextAlign = "left" | "center" | "right";
export type ImportedText = {
  text: string;
  /** Points from the sheet's top-left. */
  box: Rect;
  font: string;
  /** Other fonts in the box (a bold word): the box is set in `font`. */
  otherFonts: string[];
  sizePt: number;
  color: string;
  align: TextAlign;
  lineHeight: number;
  /** How many lines the designer's box set the words on. */
  lines: number;
  glowPt: number;
  glowColor: string;
  /** The letters were only in the effect picture: their colour was read from it. */
  baked: boolean;
  /** Read from an effect picture: a person should look at the result. */
  effect: boolean;
  skewed: boolean;
};

export type DroppedText = { text: string; why: "under-art" | "invisible" | "off-sheet" | "duplicate" };

const area = (r: Rect) => Math.max(0, r.w) * Math.max(0, r.h);
const overlap = (a: Rect, b: Rect) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
};
const visible = (im: PdfImage): Rect => {
  if (!im.clip) return im.rect;
  const x = Math.max(im.rect.x, im.clip.x), y = Math.max(im.rect.y, im.clip.y);
  return { x, y, w: Math.min(im.rect.x + im.rect.w, im.clip.x + im.clip.w) - x, h: Math.min(im.rect.y + im.rect.h, im.clip.y + im.clip.h) - y };
};
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1]! : 0; };
const most = <T,>(v: T[]) => { const c = new Map<T, number>(); for (const x of v) c.set(x, (c.get(x) ?? 0) + 1); return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]; };

type Line = { glyphs: PdfGlyph[]; x0: number; x1: number; y: number; size: number; mcid: number | null; order: number };
type Para = { lines: Line[]; font: string; fonts: string[]; size: number; color: string; alpha: number; mode: number; order: number; skewed: boolean };

/** Letters into lines: the same paragraph tag and baseline, in paint order. */
function linesOf(glyphs: PdfGlyph[], t: ImportTuning): Line[] {
  const lines: Line[] = [];
  for (const g of glyphs) {
    const l = lines[lines.length - 1];
    const sameLine = l && l.mcid === g.mcid && Math.abs(l.y - g.y) <= t.matchPt && g.x >= l.x0 - t.matchPt && g.x <= l.x1 + g.sizePt;
    if (sameLine) { l.glyphs.push(g); l.x1 = Math.max(l.x1, g.x + g.w); l.x0 = Math.min(l.x0, g.x); l.size = Math.max(l.size, g.sizePt); }
    else lines.push({ glyphs: [g], x0: g.x, x1: g.x + g.w, y: g.y, size: g.sizePt, mcid: g.mcid, order: g.order });
  }
  return lines;
}

/** A line's words. A wide move of the pen between letters is a space the PDF did not draw as a letter. */
const lineText = (l: Line) => {
  let out = "";
  l.glyphs.forEach((g, i) => {
    const prev = l.glyphs[i - 1];
    if (prev && g.text.trim() && prev.text.trim() && g.x - (prev.x + prev.w) > 0.2 * g.sizePt) out += " ";
    out += g.text;
  });
  return out.replace(/\s+/g, " ").trim();
};
/** A line's ink, without the spaces at its ends (they would move the edges). */
const inkOf = (l: Line) => {
  const ink = l.glyphs.filter((g) => g.text.trim());
  return ink.length ? { x0: Math.min(...ink.map((g) => g.x)), x1: Math.max(...ink.map((g) => g.x + g.w)) } : { x0: l.x0, x1: l.x1 };
};

/** Lines into paragraphs: a tagged PDF names each paragraph; an untagged one starts one at every line. */
function parasOf(lines: Line[]): Para[] {
  const paras: Para[] = [];
  for (const l of lines) {
    if (!lineText(l)) continue;
    const g0 = l.glyphs.find((g) => g.text.trim()) ?? l.glyphs[0]!;
    const p = paras[paras.length - 1];
    if (p && l.mcid != null && p.lines[0]!.mcid === l.mcid) { p.lines.push(l); p.fonts.push(...l.glyphs.map((g) => g.font)); continue; }
    paras.push({ lines: [l], font: g0.font, fonts: l.glyphs.map((g) => g.font), size: l.size, color: g0.color, alpha: g0.alpha, mode: g0.mode, order: l.order, skewed: l.glyphs.some((g) => g.skewed) });
  }
  for (const p of paras) p.font = most(p.fonts.filter(Boolean)) ?? p.font;
  return paras;
}

const boxOf = (lines: Line[]): Rect => {
  const top = Math.min(...lines.map((l) => l.y - Math.max(...l.glyphs.map((g) => g.ascent)) * l.size));
  const bottom = Math.max(...lines.map((l) => l.y + Math.max(...l.glyphs.map((g) => g.descent)) * l.size));
  const x0 = Math.min(...lines.map((l) => inkOf(l).x0)), x1 = Math.max(...lines.map((l) => inkOf(l).x1));
  return { x: x0, y: top, w: x1 - x0, h: bottom - top };
};

function alignOf(lines: Line[], t: ImportTuning): TextAlign {
  if (lines.length < 2) return "center";
  const ink = lines.map(inkOf);
  const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
  if (spread(ink.map((i) => i.x0)) <= t.matchPt) return "left";
  if (spread(ink.map((i) => (i.x0 + i.x1) / 2)) <= t.matchPt) return "center";
  if (spread(ink.map((i) => i.x1)) <= t.matchPt) return "right";
  return "left";
}

type Group = { paras: Para[]; effect: PdfImage | null };

/**
 * The sheet's text boxes, and which pictures are effects (to leave out of the art). `art` is every picture that is
 * not an effect, in paint order.
 */
export function readSheetText(sheet: PdfSheet, t: ImportTuning): { groups: Group[]; dropped: DroppedText[]; effects: Set<number>; art: PdfImage[] } {
  const dropped: DroppedText[] = [];
  const sheetRect = { x: 0, y: 0, w: sheet.widthPt, h: sheet.heightPt };
  const real = parasOf(linesOf(sheet.glyphs.filter((g) => !g.artifact), t));
  const copies = parasOf(linesOf(sheet.glyphs.filter((g) => g.artifact), t));

  // An effect picture: not a figure, transparent, and drawn round words (a copy or the words themselves).
  const effects = new Set<number>();
  const effectFor = new Map<Para, PdfImage>();
  const words = (p: Para) => p.lines.map(lineText).join(" ");
  // Each effect is for the words drawn since the last picture: the words themselves, or the copies Canva draws
  // first (one effect can cover a title of several paragraphs).
  let since = -1;
  for (const im of sheet.images) {
    const after = since;
    since = im.order;
    if (im.figure || !im.hasAlpha) continue;
    const r = visible(im);
    const hit = [...real, ...copies].filter((p) => { const b = boxOf(p.lines); return p.order > after && p.order < im.order && area(b) > 0 && overlap(r, b) >= 0.8 * area(b); });
    if (!hit.length) continue;
    effects.add(im.seq);
    for (const p of hit) {
      // Visible words drawn before an effect are not its words: Canva draws those after it, from a copy.
      if (real.includes(p) && !(p.alpha < 0.01 || p.mode === 3 || p.mode === 7)) continue;
      const target = real.includes(p) ? p : real.find((q) => !effectFor.has(q) && words(q) === words(p) && overlap(boxOf(q.lines), boxOf(p.lines)) >= 0.8 * area(boxOf(p.lines)));
      if (target && !effectFor.has(target)) effectFor.set(target, im);
    }
  }
  const art = sheet.images.filter((im) => !effects.has(im.seq));

  const kept: Para[] = [];
  for (const p of real) {
    const b = boxOf(p.lines);
    const words = p.lines.map(lineText).join(" ");
    if (overlap(b, sheetRect) < 0.5 * area(b)) { dropped.push({ text: words, why: "off-sheet" }); continue; }
    // Covered by an opaque picture painted after it: left under the art.
    const cover = art.find((im) => im.order > p.order && !im.hasAlpha && im.alpha >= 0.99 && overlap(visible(im), b) >= 0.9 * area(b));
    if (cover) { dropped.push({ text: words, why: "under-art" }); continue; }
    if ((p.alpha < 0.01 || p.mode === 3 || p.mode === 7) && !effectFor.has(p)) { dropped.push({ text: words, why: "invisible" }); continue; }
    const twin = kept.find((q) => q.lines.map(lineText).join(" ") === words && Math.abs(boxOf(q.lines).x - b.x) <= t.matchPt && Math.abs(boxOf(q.lines).y - b.y) <= t.matchPt);
    if (twin) { dropped.push({ text: words, why: "duplicate" }); continue; }
    kept.push(p);
  }

  // Paragraphs into boxes: the same look, lined up, one under the other.
  const groups: Group[] = [];
  for (const p of kept) {
    const g = groups[groups.length - 1];
    const last = g?.paras[g.paras.length - 1];
    const fx = effectFor.get(p) ?? null;
    if (g && last) {
      const lb = boxOf(last.lines), pb = boxOf(p.lines);
      const gap = p.lines[0]!.y - last.lines[last.lines.length - 1]!.y;
      const sameLook = last.font === p.font && last.color === p.color && Math.abs(last.size - p.size) <= 0.1 * p.size && last.alpha === p.alpha && (g.effect?.seq ?? null) === (fx?.seq ?? null);
      // Centred lines can differ by a trailing comma or space.
      const lined = Math.abs(lb.x - pb.x) <= t.matchPt || Math.abs(lb.x + lb.w / 2 - (pb.x + pb.w / 2)) <= Math.max(t.matchPt, 0.25 * p.size) || Math.abs(lb.x + lb.w - (pb.x + pb.w)) <= t.matchPt;
      if (sameLook && lined && gap > 0 && gap <= t.boxGapLines * p.size * 1.2) { g.paras.push(p); continue; }
    }
    groups.push({ paras: [p], effect: fx });
  }
  return { groups, dropped, effects, art };
}

/** The box's words: soft-wrapped lines joined, paragraphs on their own lines, blank lines kept. */
function wordsOf(paras: Para[], lineGap: number): string {
  const out: string[] = [];
  paras.forEach((p, i) => {
    if (i > 0) {
      const gap = p.lines[0]!.y - paras[i - 1]!.lines[paras[i - 1]!.lines.length - 1]!.y;
      for (let k = Math.round(gap / lineGap) - 1; k > 0; k--) out.push("");
    }
    out.push(p.lines.map(lineText).join(" "));
  });
  return out.join("\n");
}

/** Line spacing in points: from wrapped lines, else from paragraph to paragraph, else 1.2 of the size. */
function lineGapOf(paras: Para[]): number {
  const gaps: number[] = [];
  for (const p of paras) for (let i = 1; i < p.lines.length; i++) gaps.push(p.lines[i]!.y - p.lines[i - 1]!.y);
  if (!gaps.length) for (let i = 1; i < paras.length; i++) gaps.push(paras[i]!.lines[0]!.y - paras[i - 1]!.lines[paras[i - 1]!.lines.length - 1]!.y);
  const g = gaps.filter((x) => x > 0);
  return g.length ? Math.min(...g) : paras[0]!.size * 1.2;
}

/**
 * What an effect picture shows round a text: the letters' colour (when the letters are in it), and the glow's
 * colour and reach. A glow behind visible letters (Canva's shadow with no offset) is the whole picture; round
 * letters drawn in the picture it is the half-transparent part.
 */
export function lookFromEffect(px: Pixels, im: PdfImage, text: Rect, sizePt: number, baked: boolean): { color: string; glowColor: string; glowPt: number } | null {
  if (px.channels !== 4) return null;
  const sx = px.width / im.rect.w;
  const core: number[][] = [], halo: number[][] = [], all: number[][] = [];
  let minX = px.width, maxX = -1;
  for (let y = 0; y < px.height; y++) {
    for (let x = 0; x < px.width; x++) {
      const k = (y * px.width + x) * 4, al = px.data[k + 3]!;
      if (al < 13) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      const rgb = [px.data[k]!, px.data[k + 1]!, px.data[k + 2]!];
      all.push(rgb);
      if (al >= 242) core.push(rgb);
      else if (al >= 25 && al <= 200) halo.push(rgb);
    }
  }
  if (maxX < 0) return null;
  const col = (v: number[][]) => `#${[0, 1, 2].map((c) => Math.round(median(v.map((p) => p[c]!))).toString(16).padStart(2, "0")).join("")}`;
  // How far the effect reaches past the words on the left and right (the box's height includes empty descent),
  // in points: about the glow's blur radius.
  const reach = Math.max(0, Math.min((text.x - im.rect.x) * sx - minX, maxX - (text.x + text.w - im.rect.x) * sx)) / sx;
  const glow = baked ? (halo.length > 0.05 * all.length ? reach * 0.6 : 0) : Math.max(reach * 0.6, sizePt * 0.05);
  const glowColor = baked ? (halo.length ? col(halo) : "#ffffff") : col(all);
  return { color: core.length ? col(core) : "#ffffff", glowColor, glowPt: Math.round(Math.min(24, glow) * 10) / 10 };
}

/** The sheet's text boxes with their look. `pixelsOf` reads an effect picture when one holds the look. */
export async function importTexts(sheet: PdfSheet, t: ImportTuning, pixelsOf: (name: string) => Promise<Pixels | null>) {
  const { groups, dropped, effects, art } = readSheetText(sheet, t);
  const texts: ImportedText[] = [];
  // An effect drawn round several boxes reaches past all of them together.
  const reachOf = new Map<number, Rect>();
  for (const g of groups) {
    if (!g.effect) continue;
    const b = boxOf(g.paras.flatMap((p) => p.lines)), u = reachOf.get(g.effect.seq);
    reachOf.set(g.effect.seq, u ? { x: Math.min(u.x, b.x), y: Math.min(u.y, b.y), w: Math.max(u.x + u.w, b.x + b.w) - Math.min(u.x, b.x), h: Math.max(u.y + u.h, b.y + b.h) - Math.min(u.y, b.y) } : b);
  }
  for (const g of groups) {
    const lines = g.paras.flatMap((p) => p.lines);
    const box = boxOf(lines);
    const first = g.paras[0]!;
    const lineGap = lineGapOf(g.paras);
    const fonts = [...new Set(g.paras.flatMap((p) => p.fonts))];
    const font = most(g.paras.flatMap((p) => p.fonts)) ?? first.font;
    const baked = first.alpha < 0.01 || first.mode === 3 || first.mode === 7;
    let color = first.color, glowPt = 0, glowColor = "#ffffff";
    if (g.effect) {
      const px = await pixelsOf(g.effect.name);
      const look = px && lookFromEffect(px, g.effect, reachOf.get(g.effect.seq) ?? box, first.size, baked);
      if (look) { glowPt = look.glowPt; glowColor = look.glowColor; if (baked) color = look.color; }
    }
    texts.push({
      text: wordsOf(g.paras, lineGap), box, font, otherFonts: fonts.filter((f) => f !== font), sizePt: Math.round(first.size * 10) / 10, color,
      align: alignOf(lines, t), lineHeight: lines.length > 1 ? Math.round((lineGap / first.size) * 100) / 100 : 1.2, lines: lines.length,
      glowPt, glowColor, baked, effect: !!g.effect, skewed: g.paras.some((p) => p.skewed),
    });
  }
  return { texts, dropped, effects, art };
}

/**
 * How to render the sheet's art: at the resolution of its biggest picture (never below it on either axis, so
 * nothing is downsampled), shifted by under a pixel so that picture starts on a whole pixel.
 */
export function artPlan(sheet: PdfSheet, art: PdfImage[], t: Pick<ImportTuning, "vectorDpi">): RenderPlan & { dpi: number; stretchPct: number; vector: boolean } {
  const pics = art.filter((im) => im.widthPx > 0 && im.heightPx > 0 && area(visible(im)) > 0);
  if (!pics.length) {
    const scale = t.vectorDpi / 72;
    return { scale, width: Math.round(sheet.widthPt * scale), height: Math.round(sheet.heightPt * scale), offsetX: 0, offsetY: 0, dpi: t.vectorDpi, stretchPct: 0, vector: true };
  }
  const main = pics.reduce((a, b) => (area(visible(b)) > area(visible(a)) ? b : a));
  const sx = main.widthPx / main.rect.w, sy = main.heightPx / main.rect.h;
  const scale = Math.max(sx, sy);
  const ix = main.rect.x * scale, iy = main.rect.y * scale;
  return {
    scale, width: Math.round(sheet.widthPt * scale), height: Math.round(sheet.heightPt * scale),
    offsetX: Math.round(ix) - ix, offsetY: Math.round(iy) - iy,
    // A point is 1/72 inch; the art prints at the sheet's size.
    dpi: Math.round(Math.min(sx, sy) * 72),
    stretchPct: Math.round(Math.abs(sx / sy - 1) * 1000) / 10,
    vector: false,
  };
}
