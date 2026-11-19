"use client";

import { useEffect, useMemo, useState } from "react";
import type { Box } from "@/stories/book";
import { previewGender } from "@/stories/characters";
import { canvasMeasure, fitText, type Measure } from "@/stories/text-fit";
import { renderTokens, type SlotValue } from "@/stories/tokens";

/**
 * Story text drawn over a picture, for previews. Until text styles carry fonts (phase 3) the preview sets text in
 * the app's sans and fits it to its box, centred.
 */

/** Measures text in the app's own font. Re-measures once web fonts have loaded, so sizes do not jump later. */
export function useTextMeasure(): { measure: Measure; family: string } | null {
  const [ready, setReady] = useState(0);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => { if (live) setReady((n) => n + 1); });
    return () => { live = false; };
  }, []);
  return useMemo(() => {
    if (typeof document === "undefined") return null;
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return null;
    const family = getComputedStyle(document.body).fontFamily || "sans-serif";
    return { measure: canvasMeasure(ctx, family), family };
  }, [ready]);
}

/** The tokens' values when no one is ordering: each character's own name, as drawn (or the first gender allowed). */
export const drawnSlots = (characters: { tag: string; name: string; gender: "boy" | "girl" | null; allowedGenders: ("boy" | "girl")[] }[]): Record<string, SlotValue> =>
  Object.fromEntries(characters.map((c) => [c.tag, { name: c.name, gender: previewGender(c) }]));

/** Which words a block shows: the Arabic text in a right-to-left book when there is one. */
export const wordsOf = (t: { text: string; textAr: string | null }, rtl: boolean) => (rtl && t.textAr?.trim() ? { words: t.textAr, rtl: true } : { words: t.text, rtl: false });

/**
 * The placed text blocks of one picture, as absolutely placed lines over it. The parent is the picture's own box
 * (the same size as the picture as shown); `scale` is shown pixels per picture pixel.
 */
export function TextLayer({ texts, scale, slots, rtl, color = "currentColor" }: { texts: { id: string; text: string; textAr: string | null; box: Box | null }[]; scale: number; slots: Record<string, SlotValue>; rtl: boolean; color?: string }) {
  const m = useTextMeasure();
  if (!m || !scale) return null;
  return (
    <>
      {texts.filter((t) => t.box).map((t) => {
        const b = t.box!;
        const w = wordsOf(t, rtl);
        const box = { w: b.w * scale, h: b.h * scale };
        const fit = fitText(renderTokens(w.words, slots), box, m.measure);
        return (
          <div key={t.id} dir={w.rtl ? "rtl" : undefined} lang={w.rtl ? "ar" : undefined} aria-hidden
            className="pointer-events-none absolute flex flex-col items-center justify-center overflow-hidden text-center"
            style={{ left: b.x * scale, top: b.y * scale, width: box.w, height: box.h, fontFamily: m.family, fontSize: fit.size, lineHeight: 1.25, color }}>
            {fit.lines.map((l, i) => <span key={i} className="block whitespace-pre">{l}</span>)}
          </div>
        );
      })}
    </>
  );
}
