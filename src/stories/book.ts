/**
 * How a story's pictures become the pages of the printed book. Pure, so the server, the preview and the tests agree.
 *
 * A picture is a "single" (one book page) or a "spread" (one picture across two facing pages, split at the fold).
 * The book opens flat with no separate cover: book pages 1–2 face each other, then 3–4, and so on, in reading
 * order. A right-to-left book reads the right half of a spread first.
 */

export type Layout = "single" | "spread";
export type PageSize = { widthMm: number; heightMm: number };

/** "300x270" (millimetres, width by height), as listed in Settings. */
export function parsePageSize(s: string): PageSize | null {
  const m = /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(s.trim());
  if (!m) return null;
  const widthMm = Number(m[1]), heightMm = Number(m[2]);
  return widthMm > 0 && heightMm > 0 ? { widthMm, heightMm } : null;
}
export const pageSizeKey = (p: PageSize) => `${p.widthMm}x${p.heightMm}`;
export const pageSizeText = (p: PageSize) => `${p.widthMm} × ${p.heightMm} mm`;

/** Width over height that a picture of this layout needs on pages of this size. */
export const shapeOf = (size: PageSize, layout: Layout) => ((layout === "spread" ? 2 : 1) * size.widthMm) / size.heightMm;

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

/** Every book page in reading order. Spreads take two pages; a right-to-left spread starts with its right half. */
export function bookPages(pictures: { id: string; layout: Layout }[], rtl: boolean): BookPage[] {
  const out: BookPage[] = [];
  for (const p of pictures) {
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
    if (p.layout === "spread") {
      if (at % 2 === 0) out.push({ pageId: p.id, number: p.number, bookPages: [at, at + 1] });
      at += 2;
    } else at += 1;
  }
  return out;
}

/** The story's page size, when one is set. */
export function storyPageSize(s: { pageWidthMm: number | null; pageHeightMm: number | null }): PageSize | null {
  return s.pageWidthMm && s.pageHeightMm ? { widthMm: s.pageWidthMm, heightMm: s.pageHeightMm } : null;
}
