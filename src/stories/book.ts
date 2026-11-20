/**
 * How a story's pictures become the pages of the printed book. Pure, so the server, the preview and the tests agree.
 *
 * A picture is a "single" (one book page), a "spread" (one picture across two facing pages, split at the fold) or
 * the "cover" (the back and front covers side by side, with the spine between them). Inside, the book opens flat:
 * book pages 1–2 face each other, then 3–4, and so on, in reading order. A right-to-left book reads the right half
 * of a spread first. The cover is outside the page numbers: the book opens on its front and closes on its back.
 */

export type Layout = "single" | "spread" | "cover";
export type PageSize = {
  widthMm: number; heightMm: number;
  /** The cover's spine, between the back and the front covers. 0 or missing: none. */
  spineMm?: number;
};
export type CoverSide = "front" | "back";

/** "300x270" (millimetres, width by height), as listed in Settings. */
export function parsePageSize(s: string): PageSize | null {
  const m = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(s.trim());
  if (!m) return null;
  const widthMm = Number(m[1]), heightMm = Number(m[2]);
  return widthMm > 0 && heightMm > 0 ? { widthMm, heightMm } : null;
}
export const pageSizeKey = (p: PageSize) => `${p.widthMm}x${p.heightMm}`;
export const pageSizeText = (p: PageSize) => `${p.widthMm} × ${p.heightMm} mm`;

/** How wide a picture of this layout prints, in millimetres: one page, two, or two and the spine. */
export const widthMmOf = (size: PageSize, layout: Layout) => (layout === "single" ? size.widthMm : 2 * size.widthMm + (layout === "cover" ? size.spineMm ?? 0 : 0));

/** Width over height that a picture of this layout needs on pages of this size. */
export const shapeOf = (size: PageSize, layout: Layout) => widthMmOf(size, layout) / size.heightMm;

/** Picture pixels per printed millimetre. */
export const pxPerMm = (pic: { width: number; layout: Layout }, size: PageSize) => pic.width / widthMmOf(size, pic.layout);

/** Which half of the cover picture is the front: as set for the story, else the right in a left-to-right book. */
export const coverFront = (s: { coverFront?: "left" | "right" | null; readingDirection?: "ltr" | "rtl" }): "left" | "right" =>
  s.coverFront ?? (s.readingDirection === "rtl" ? "left" : "right");

/**
 * The part of a picture between its two halves, in picture pixels: the fold of a spread (no width) or the cover's
 * spine. Null on a single page.
 */
export function middleOf(pic: { width: number; layout: Layout }, size: PageSize | null): { x0: number; x1: number } | null {
  if (pic.layout === "single") return null;
  const spine = pic.layout === "cover" && size ? (size.spineMm ?? 0) * pxPerMm(pic, size) : 0;
  return { x0: pic.width / 2 - spine / 2, x1: pic.width / 2 + spine / 2 };
}

/**
 * The part of the picture a book page shows, as fractions of its width: a whole single page, half a spread, or
 * one side of the cover (without the spine).
 */
export function regionOf(pic: { width: number; layout: Layout }, size: PageSize | null, half: "left" | "right" | null): { x0: number; x1: number } {
  if (!half || pic.layout === "single") return { x0: 0, x1: 1 };
  const m = middleOf(pic, size)!;
  return half === "left" ? { x0: 0, x1: m.x0 / pic.width } : { x0: m.x1 / pic.width, x1: 1 };
}

/** How far a picture's shape is from a target shape, as a fraction (0.01 = 1% wider or narrower). */
const offBy = (ratio: number, target: number) => Math.abs(ratio / target - 1);

/**
 * The layout a picture fits on pages of this size: the closer of single and spread. `fits` is false when it is
 * more than `tolerance` off either shape, so it would be cropped or bordered in print.
 */
export function fitLayout(width: number, height: number, size: PageSize, tolerance: number): { layout: Layout; off: number; fits: boolean } {
  const r = width / height;
  const single = offBy(r, shapeOf(size, "single")), spread = offBy(r, shapeOf(size, "spread"));
  const layout: Layout = spread < single ? "spread" : "single";
  const off = Math.min(single, spread);
  return { layout, off, fits: off <= tolerance };
}

/** The page size from the list that most of these pictures fit (as singles or spreads); the first one on a tie. */
export function guessPageSize(images: { width: number; height: number }[], sizes: PageSize[], tolerance: number): PageSize | null {
  let best: PageSize | null = null, bestScore = -1;
  for (const s of sizes) {
    const score = images.filter((i) => fitLayout(i.width, i.height, s, tolerance).fits).length;
    if (score > bestScore) { best = s; bestScore = score; }
  }
  return bestScore > 0 ? best : null;
}

/** The largest centred rectangle of this picture with the shape the layout needs. */
export function cropToShape(width: number, height: number, size: PageSize, layout: Layout): { left: number; top: number; width: number; height: number } {
  const target = shapeOf(size, layout);
  if (width / height > target) {
    const w = Math.max(1, Math.round(height * target));
    return { left: Math.floor((width - w) / 2), top: 0, width: w, height };
  }
  const h = Math.max(1, Math.round(width / target));
  return { left: 0, top: Math.floor((height - h) / 2), width, height: h };
}

export type BookPage = {
  /** Book page number, 1-based, in reading order. */
  number: number;
  /** The picture it shows (null: a blank page added so a right-to-left book opens on page 1). */
  pageId: string | null;
  /** Which half of a spread, or null for a single page. */
  half: "left" | "right" | null;
};

/** Every book page in reading order. Spreads take two pages; a right-to-left spread starts with its right half. The cover has no page number. */
export function bookPages(pictures: { id: string; layout: Layout }[], rtl: boolean): BookPage[] {
  const out: BookPage[] = [];
  for (const p of pictures) {
    if (p.layout === "cover") continue;
    if (p.layout === "spread") {
      const halves: ("left" | "right")[] = rtl ? ["right", "left"] : ["left", "right"];
      for (const half of halves) out.push({ number: out.length + 1, pageId: p.id, half });
    } else out.push({ number: out.length + 1, pageId: p.id, half: null });
  }
  return out;
}

/**
 * Spreads that would print across a page turn instead of on facing pages: a spread must start on an odd book
 * page (1, 3, 5…), since pages 1–2, 3–4… face each other.
 */
export function brokenSpreads(pictures: { id: string; number: number; layout: Layout }[]): { pageId: string; number: number; bookPages: [number, number] }[] {
  const out: { pageId: string; number: number; bookPages: [number, number] }[] = [];
  let at = 1;
  for (const p of pictures) {
    if (p.layout === "cover") continue;
    if (p.layout === "spread") {
      if (at % 2 === 0) out.push({ pageId: p.id, number: p.number, bookPages: [at, at + 1] });
      at += 2;
    } else at += 1;
  }
  return out;
}

/** The cover's two sides, front first: which picture and which half of it. Empty when the story has no cover. */
export function coverPages(pictures: { id: string; layout: Layout }[], front: "left" | "right"): { pageId: string; side: CoverSide; half: "left" | "right" }[] {
  const c = pictures.find((p) => p.layout === "cover");
  return c ? [{ pageId: c.id, side: "front", half: front }, { pageId: c.id, side: "back", half: front === "left" ? "right" : "left" }] : [];
}

/** The story's page size (with the cover's spine), when one is set. */
export function storyPageSize(s: { pageWidthMm: number | null; pageHeightMm: number | null; spineMm?: number }): PageSize | null {
  return s.pageWidthMm && s.pageHeightMm ? { widthMm: s.pageWidthMm, heightMm: s.pageHeightMm, spineMm: s.spineMm ?? 0 } : null;
}

/** A rectangle in pixels of a page's picture (a spread's box is on the whole spread). */
export type Box = { x: number; y: number; w: number; h: number };

/** Whole pixels, inside the picture, at least 1 by 1. */
export function clampBox(b: Box, width: number, height: number): Box {
  const x = Math.min(Math.max(0, Math.round(b.x)), width - 1), y = Math.min(Math.max(0, Math.round(b.y)), height - 1);
  return { x, y, w: Math.max(1, Math.min(width - x, Math.round(b.w))), h: Math.max(1, Math.min(height - y, Math.round(b.h))) };
}

/** The same place on a picture of another size (a replaced page). */
export const scaleBox = (b: Box, from: { width: number; height: number }, to: { width: number; height: number }): Box =>
  clampBox({ x: (b.x * to.width) / from.width, y: (b.y * to.height) / from.height, w: (b.w * to.width) / from.width, h: (b.h * to.height) / from.height }, to.width, to.height);

/** The same place after the picture is cut to `r` (a crop, or one half of a split). */
export const cutBox = (b: Box, r: { left: number; top: number; width: number; height: number }): Box => {
  const x0 = Math.max(b.x, r.left), y0 = Math.max(b.y, r.top);
  const x1 = Math.min(b.x + b.w, r.left + r.width), y1 = Math.min(b.y + b.h, r.top + r.height);
  return clampBox({ x: x0 - r.left, y: y0 - r.top, w: x1 - x0, h: y1 - y0 }, r.width, r.height);
};

export type TextPlacement = {
  /** The half of a spread or cover the box sits on (by its centre); null on a single page. */
  half: "left" | "right" | null;
  /** The box runs across the fold of a spread (the binding cuts the words in two) or the cover's spine. */
  crossesFold: boolean;
  /** Closer than the safe margin to the trim, the fold or the spine; null when the book has no page size yet. */
  outsideSafe: boolean | null;
  /** The safe area, in pixels of the picture, for drawing it. */
  safe: { mx: number; my: number } | null;
  /** The fold or the spine, in pixels of the picture; null on a single page. */
  middle: { x0: number; x1: number } | null;
};

/** Where a text box sits on the printed book, and whether it keeps clear of the trim, the fold and the spine. */
export function textPlacement(b: Box, pic: { width: number; height: number; layout: Layout }, size: PageSize | null, safeMm: number): TextPlacement {
  const middle = middleOf(pic, size);
  const half = middle ? (b.x + b.w / 2 < pic.width / 2 ? "left" : "right") : null;
  const crossesFold = !!middle && b.x < middle.x1 && b.x + b.w > middle.x0;
  if (!size) return { half, crossesFold, outsideSafe: null, safe: null, middle };
  const per = pxPerMm(pic, size);
  const mx = safeMm * per, my = (safeMm * pic.height) / size.heightMm;
  const outsideSafe = b.x < mx || b.y < my || b.x + b.w > pic.width - mx || b.y + b.h > pic.height - my || (!!middle && b.x < middle.x1 + mx && b.x + b.w > middle.x0 - mx);
  return { half, crossesFold, outsideSafe, safe: { mx, my }, middle };
}
