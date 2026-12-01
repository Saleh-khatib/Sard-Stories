"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TextLook, TextStyle } from "@/settings/schema";
import type { Box } from "@/stories/book";
import { previewGender } from "@/stories/characters";
import { canvasMeasure, type Measure } from "@/stories/text-fit";
import { fitStyled, glowRadius, glowShadow, lookOf, type StyledFit } from "@/stories/text-style";
import { renderTokens, type SlotValue } from "@/stories/tokens";

/**
 * Story text drawn over a picture, set in its text style: the style's font file (loaded from the storage root),
 * size, colour, glow and alignment, fitted to its box the way the publish check fits it.
 */

const fontUrl = (file: string) => `/api/files/storage/fonts/${file}`;
export const familyFor = (file: string) => `sard-font-${file.split(".")[0]}`;
/** Each font file loads once per page, whichever screen asks first. */
const loading = new Map<string, Promise<void>>();
const loaded = new Set<string>();

export function loadFont(file: string): Promise<void> {
  let p = loading.get(file);
  if (!p) {
    p = new FontFace(familyFor(file), `url(${fontUrl(file)})`).load().then((f) => { document.fonts.add(f); loaded.add(file); }, () => {});
    loading.set(file, p);
  }
  return p;
}

export type StyledText = StyledFit & { style: TextStyle; family: string };
export type TextKit = {
  /** `perMm` is box units per printed millimetre, or null when the book has no page size yet. */
  fit: (words: string, box: { w: number; h: number }, block: { style: string; look?: TextLook | null }, perMm: number | null) => StyledText;
  measure: (style: TextStyle) => Measure;
};

/**
 * Measures text in each style's font, falling back to the app's own sans until a font has loaded (or when a style
 * has none). Re-measures as fonts arrive, so sizes settle on the real letters.
 */
export function useTextKit(styles: TextStyle[] | undefined): TextKit | null {
  const [ready, setReady] = useState(0);
  const [extra, setExtra] = useState<string[]>([]);
  const files = useMemo(() => [...new Set([...(styles ?? []).map((s) => s.font), ...extra].filter((f): f is string => !!f))], [styles, extra]);
  useEffect(() => {
    let live = true;
    const bump = () => { if (live) setReady((n) => n + 1); };
    void document.fonts?.ready.then(bump);
    for (const f of files) void loadFont(f).then(bump);
    return () => { live = false; };
  }, [files]);
  return useMemo(() => {
    if (typeof document === "undefined" || !styles?.length) return null;
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return null;
    const base = getComputedStyle(document.body).fontFamily || "sans-serif";
    const familyOf = (s: TextStyle) => (s.font && loaded.has(s.font) ? `"${familyFor(s.font)}", ${base}` : base);
    const measures = new Map<string, Measure>();
    const measure = (s: TextStyle) => {
      const family = familyOf(s);
      let m = measures.get(family);
      if (!m) { m = canvasMeasure(ctx, family); measures.set(family, m); }
      return m;
    };
    return {
      measure,
      fit: (words, box, block, perMm) => {
        const style = lookOf(styles, block);
        // A text's own font (from a designer's PDF) loads the first time it is set.
        if (style.font && !loaded.has(style.font) && !loading.has(style.font)) queueMicrotask(() => setExtra((l) => (l.includes(style.font!) ? l : [...l, style.font!])));
        return { ...fitStyled(words, box, style, measure(style), perMm), style, family: familyOf(style) };
      },
    };
    // `ready` is a dependency so the text is measured again once fonts have loaded.
  }, [styles, ready]);
}

/** The tokens' values when no one is ordering: each character's own name, as drawn (or the first gender allowed). */
export const drawnSlots = (characters: { tag: string; name: string; gender: "boy" | "girl" | null; allowedGenders: ("boy" | "girl")[] }[]): Record<string, SlotValue> =>
  Object.fromEntries(characters.map((c) => [c.tag, { name: c.name, gender: previewGender(c) }]));

/** Which words a block shows: the Arabic text in a right-to-left book when there is one. */
export const wordsOf = (t: { text: string; textAr: string | null }, rtl: boolean) => (rtl && t.textAr?.trim() ? { words: t.textAr, rtl: true } : { words: t.text, rtl: false });

const justify = { left: "items-start", center: "items-center", right: "items-end" } as const;

/**
 * The placed text blocks of one picture, as absolutely placed lines over it. The parent is the picture's own box
 * (the same size as the picture as shown); `scale` is shown pixels per picture pixel and `perMm` picture pixels
 * per printed millimetre (null with no page size).
 */
export function TextLayer({ texts, scale, perMm, slots, rtl, styles, pictureGlow = false }: {
  texts: { id: string; style: string; text: string; textAr: string | null; box: Box | null; look?: TextLook | null }[];
  scale: number; perMm: number | null; slots: Record<string, SlotValue>; rtl: boolean; styles: TextStyle[] | undefined;
  /** Draw each glow as a see-through PNG behind the text instead of a CSS text-shadow (for the print PDF; see `GlowPicture`). */
  pictureGlow?: boolean;
}) {
  const kit = useTextKit(styles);
  if (!kit || !scale) return null;
  return (
    <>
      {texts.filter((t) => t.box).map((t) => {
        const b = t.box!;
        const w = wordsOf(t, rtl);
        const box = { w: b.w * scale, h: b.h * scale };
        const shownPerMm = perMm == null ? null : perMm * scale;
        const f = kit.fit(renderTokens(w.words, slots), box, t, shownPerMm);
        const glow = glowRadius(f.style, shownPerMm, f.size, f.style.sizePt);
        const asPicture = pictureGlow && glow > 0;
        return (
          <div key={t.id} dir={w.rtl ? "rtl" : undefined} lang={w.rtl ? "ar" : undefined} aria-hidden
            className={`pointer-events-none absolute flex flex-col justify-center ${justify[f.style.align]}`}
            style={{ left: b.x * scale, top: b.y * scale, width: box.w, height: box.h, fontFamily: f.family, fontSize: f.size, lineHeight: f.style.lineHeight, color: f.style.color, textAlign: f.style.align, textShadow: asPicture ? undefined : glowShadow(f.style, shownPerMm, f.size, f.style.sizePt) }}>
            {asPicture && <GlowPicture lines={f.lines} font={`${f.size}px ${f.family}`} radius={glow} color={f.style.glowColor} rtl={w.rtl} />}
            {f.lines.map((l, i) => <span key={i} data-glow-line={asPicture ? "" : undefined} className={`block whitespace-pre ${asPicture ? "relative" : ""}`}>{l}</span>)}
          </div>
        );
      })}
    </>
  );
}

/** Device pixels per CSS pixel in a glow picture: the glow is a soft blur, so twice the layout size is plenty. */
const GLOW_DENSITY = 2;

/**
 * A text's glow as a lossless see-through PNG behind its lines. Chrome prints a CSS text-shadow as a solid block of
 * the glow colour under a luminosity soft mask, and some PDF viewers (Apple's Preview and PDFKit among them) drop
 * that mask and show a solid box. A PNG with its own alpha prints as an image with an /SMask, which they draw
 * correctly. It matches `glowShadow`: two shadows of the glow colour, blur `radius` then `radius / 2`.
 * It marks itself `data-glow="pending"` until drawn, so the print page waits for it.
 */
function GlowPicture({ lines, font, radius, color, rtl }: { lines: string[]; font: string; radius: number; color: string; rtl: boolean }) {
  const ref = useRef<HTMLImageElement>(null);
  const [art, setArt] = useState<{ src: string; key: string } | null>(null);
  const pad = Math.ceil(radius * 3);
  const key = `${lines.join("\n")}|${font}|${radius}|${color}|${rtl}`;
  useLayoutEffect(() => {
    const host = ref.current?.parentElement;
    if (!host) return;
    const spans = [...host.querySelectorAll<HTMLElement>("[data-glow-line]")];
    const w = host.offsetWidth + pad * 2, h = host.offsetHeight + pad * 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(w * GLOW_DENSITY);
    canvas.height = Math.ceil(h * GLOW_DENSITY);
    const ctx = canvas.getContext("2d");
    if (!ctx || !spans.length) return;
    ctx.scale(GLOW_DENSITY, GLOW_DENSITY);
    ctx.font = font;
    ctx.direction = rtl ? "rtl" : "ltr";
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    // The letters are drawn off the canvas and only their shadow is shifted onto it, so the picture holds the glow alone.
    const away = w + radius * 4;
    ctx.fillStyle = "#000";
    ctx.shadowColor = color;
    ctx.shadowOffsetX = away * GLOW_DENSITY;
    for (const blur of [radius, radius / 2]) {
      ctx.shadowBlur = blur * GLOW_DENSITY;
      spans.forEach((span, i) => {
        const line = lines[i] ?? span.textContent ?? "";
        const m = ctx.measureText(line);
        // CSS centres the font's ascent + descent in each line box (half-leading); the canvas reports the same metrics.
        const base = span.offsetTop + (span.offsetHeight - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent;
        ctx.fillText(line, pad + span.offsetLeft - away, pad + base);
      });
    }
    setArt({ src: canvas.toDataURL("image/png"), key });
  }, [key, pad, lines, font, radius, color, rtl]);
  const drawn = art?.key === key;
  return (
    <img ref={ref} src={drawn ? art.src : undefined} alt="" data-glow={drawn ? "done" : "pending"}
      className="absolute max-w-none" style={{ left: -pad, top: -pad, width: `calc(100% + ${pad * 2}px)`, height: `calc(100% + ${pad * 2}px)`, visibility: drawn ? "visible" : "hidden" }} />
  );
}
