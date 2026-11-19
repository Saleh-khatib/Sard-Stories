/**
 * Fitting a text into its box: the largest size at which the words, wrapped at spaces, fit the box's width and
 * height. Pure: the caller gives the width of a string at a size (a canvas in the browser, the style's font file
 * through fontkit on the server), so the editor, the book preview, the publish check and the tests fit text alike.
 */

/** Width of `text` set at `size` (any unit, the same as the box). */
export type Measure = (text: string, size: number) => number;

/** The text broken into lines no wider than `width`: at spaces, and inside a word only when the word alone is wider. */
export function wrapLines(text: string, width: number, size: number, measure: Measure): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (measure(next, size) <= width) { line = next; continue; }
      if (line) out.push(line);
      line = "";
      // A word wider than the box is broken letter by letter.
      let rest = word;
      while (measure(rest, size) > width && rest.length > 1) {
        let n = rest.length - 1;
        while (n > 1 && measure(rest.slice(0, n), size) > width) n--;
        out.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}

export type Fit = {
  size: number;
  lines: string[];
  /** Even at the smallest size allowed the words do not fit: they run past the box. */
  overflow: boolean;
};

/**
 * The largest size (to a 1/2000 of the box height) at which the text fits. `lineHeight` is a multiple of the size;
 * `max` caps the size (a style's size) and `min` is the smallest it may shrink to. An empty text fits at `max`.
 */
export function fitText(text: string, box: { w: number; h: number }, measure: Measure, opts: { lineHeight?: number; max?: number; min?: number } = {}): Fit {
  const lh = opts.lineHeight ?? 1.25;
  const max = Math.max(opts.min ?? 1, Math.min(opts.max ?? Infinity, box.h / lh));
  const min = opts.min ?? Math.max(0.5, box.h / 400);
  const fits = (size: number) => {
    const lines = wrapLines(text, box.w, size, measure);
    return lines.length * size * lh <= box.h + 1e-6 && lines.every((l) => measure(l, size) <= box.w + 1e-6) ? lines : null;
  };
  if (!text.trim()) return { size: max, lines: [], overflow: false };
  const top = fits(max);
  if (top) return { size: max, lines: top, overflow: false };
  const bottom = fits(min);
  if (!bottom) return { size: min, lines: wrapLines(text, box.w, min, measure), overflow: true };
  let lo = min, hi = max, best: Fit = { size: min, lines: bottom, overflow: false };
  for (let i = 0; i < 24 && hi - lo > Math.max(0.25, box.h / 2000); i++) {
    const mid = (lo + hi) / 2;
    const lines = fits(mid);
    if (lines) { best = { size: mid, lines, overflow: false }; lo = mid; } else hi = mid;
  }
  return best;
}

/** A Measure from a 2D canvas context and a CSS font family (browser only). */
export function canvasMeasure(ctx: CanvasRenderingContext2D, family: string): Measure {
  return (text, size) => { ctx.font = `${size}px ${family}`; return ctx.measureText(text).width; };
}
