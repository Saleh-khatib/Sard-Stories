import type { TextStyle } from "../settings/schema";
import type { Layout, PageSize } from "./book";
import { fitText, type Fit, type Measure } from "./text-fit";

/**
 * Story text in its style: the style's size is in points on the printed page, so it becomes picture pixels
 * through the book's page size. Text set at that size that overflows its box shrinks, down to the style's
 * smallest size; below that it overflows and the page is flagged. Pure, for the browser and the server alike.
 */

export type { TextStyle };
export const MM_PER_PT = 25.4 / 72;

/** Picture pixels per millimetre of the printed page. A spread is two pages wide. */
export const pxPerMm = (pic: { width: number; layout: Layout }, size: PageSize) => pic.width / ((pic.layout === "spread" ? 2 : 1) * size.widthMm);

/** A text's style by its name; a name no longer in Settings falls back to the first style. */
export const styleOf = (styles: TextStyle[], name: string): TextStyle => styles.find((s) => s.name === name) ?? styles[0]!;

/** A style's point size in picture pixels. */
export const styleSizePx = (style: Pick<TextStyle, "sizePt">, perMm: number) => style.sizePt * MM_PER_PT * perMm;

export type StyledFit = Fit & {
  /** The style's own size in box units; null when the book has no page size yet (then the text fills its box). */
  target: number | null;
};

/**
 * Words fitted into a box in a style. `perMm` is box units per printed millimetre (picture pixels per mm times
 * the screen scale), or null with no page size: then the text fits the box as large as it goes.
 */
export function fitStyled(words: string, box: { w: number; h: number }, style: Pick<TextStyle, "sizePt" | "lineHeight" | "minShrinkPct">, measure: Measure, perMm: number | null): StyledFit {
  if (perMm == null) return { ...fitText(words, box, measure, { lineHeight: style.lineHeight }), target: null };
  const target = styleSizePx(style, perMm);
  return { ...fitText(words, box, measure, { lineHeight: style.lineHeight, max: target, min: (target * style.minShrinkPct) / 100 }), target };
}

/** The glow as a CSS text-shadow at a size in box units, or undefined when the style has none. */
export function glowShadow(style: Pick<TextStyle, "glowPt" | "glowColor">, perMm: number | null, size: number, sizePt: number): string | undefined {
  if (!style.glowPt) return undefined;
  // Without a page size the glow keeps its share of the letter size.
  const r = perMm == null ? (size * style.glowPt) / sizePt : style.glowPt * MM_PER_PT * perMm;
  return `0 0 ${r.toFixed(2)}px ${style.glowColor}, 0 0 ${(r / 2).toFixed(2)}px ${style.glowColor}`;
}
