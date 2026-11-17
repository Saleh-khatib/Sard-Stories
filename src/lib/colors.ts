/**
 * Data colours live as CSS tokens in globals.css. CSS can use them as var(); canvas code (Konva, 2D contexts)
 * needs a resolved colour string, so it reads the token at draw time.
 */

export const CAST_COLOURS = 8;

/** A cast colour for CSS (inline style, border, background). i is the person's index. */
export const castVar = (i: number) => `var(--cast-${(((i % CAST_COLOURS) + CAST_COLOURS) % CAST_COLOURS) + 1})`;

/** The resolved value of a token such as "--mask", for canvas drawing. Falls back when there is no document (server, tests). */
export function readToken(name: `--${string}`, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** A cast colour resolved for canvas drawing. */
export const castColour = (i: number) => readToken(`--cast-${(((i % CAST_COLOURS) + CAST_COLOURS) % CAST_COLOURS) + 1}`, "#3b82f6");
