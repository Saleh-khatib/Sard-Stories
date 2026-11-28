import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

/**
 * Reads a designer's PDF (Canva's "PDF Print", Illustrator) as what was drawn on each sheet: every picture with
 * where it sits and how it is clipped, and every letter with its font, size, colour, opacity and the tag the
 * exporter put round it. Positions are PDF points from the sheet's top-left corner. Nothing here decides what is
 * art and what is text; `pdf-import.ts` does that from these facts.
 */

export type Rect = { x: number; y: number; w: number; h: number };
type M = [number, number, number, number, number, number];

export type PdfImage = {
  /** pdf.js's name for the picture: good for reading its pixels, but it changes each time a sheet is read. */
  name: string;
  /** The picture's place among the sheet's pictures (0 first): stable across readings, so a render can skip it. */
  seq: number;
  /** Paint order on the sheet, shared with the letters. */
  order: number;
  widthPx: number;
  heightPx: number;
  /** Where the whole picture is drawn, in points (it may run past the sheet: bleed). */
  rect: Rect;
  /** The visible part, when the drawing clips it (an axis-aligned box in points). */
  clip: Rect | null;
  alpha: number;
  /** The picture has its own transparency (a soft mask), as Canva's text-effect pictures do. */
  hasAlpha: boolean;
  /** Drawn inside a Figure tag: the exporter calls it a picture of the page. */
  figure: boolean;
  artifact: boolean;
  /** Turned or skewed: kept, but drawn straight. */
  skewed: boolean;
};

export type PdfGlyph = {
  order: number;
  text: string;
  /** The font's PostScript name, without the subset prefix ("FuturaLTPro-Book"). */
  font: string;
  sizePt: number;
  color: string;
  alpha: number;
  /** PDF text rendering mode; 3 and 7 draw nothing. */
  mode: number;
  x: number;
  /** The baseline. */
  y: number;
  w: number;
  ascent: number;
  descent: number;
  /** Inside an Artifact: a copy the exporter drew for an effect, not part of the text. */
  artifact: boolean;
  /** The tagged paragraph (marked-content id) the letter belongs to, when the PDF is tagged. */
  mcid: number | null;
  tag: string | null;
  skewed: boolean;
};

export type PdfSheet = { index: number; widthPt: number; heightPt: number; images: PdfImage[]; glyphs: PdfGlyph[] };
/** A picture's pixels as pdf.js decodes them: 1, 3 or 4 channels, 8 bits each. */
export type Pixels = { width: number; height: number; channels: 1 | 3 | 4; data: Buffer };

// p -> a(b(p))
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const apply = (m: M, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] as const;
const isSkewed = (m: M) => Math.abs(m[1]) > 1e-3 * Math.abs(m[0]) || Math.abs(m[2]) > 1e-3 * Math.abs(m[3]);
const intersect = (a: Rect | null, b: Rect): Rect => {
  if (!a) return b;
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
};
const hex = (v: unknown): string => {
  if (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    const [r = 0, g = 0, b = 0] = Array.from(v as ArrayLike<number>);
    return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
  }
  return "#000000";
};
const gray = (v: number) => hex([v * 255, v * 255, v * 255]);
const cmyk = (c: number, m: number, y: number, k: number) => hex([255 * (1 - c) * (1 - k), 255 * (1 - m) * (1 - k), 255 * (1 - y) * (1 - k)]);

type Font = { name?: string; loadedName?: string; fontMatrix?: number[]; ascent?: number; descent?: number; vertical?: boolean };

/** How to render a sheet: pixels per point on each axis, the picture size, and a sub-pixel shift. */
export type RenderPlan = { scale: number; width: number; height: number; offsetX: number; offsetY: number };

const TEXT_OPS = new Set<number>([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
const STROKE_COLOUR = new Set<number>([OPS.setStrokeRGBColor, OPS.setStrokeGray, OPS.setStrokeCMYKColor, OPS.setStrokeColor, OPS.setStrokeColorN]);
const FILL_COLOUR = new Set<number>([OPS.setFillRGBColor, OPS.setFillGray, OPS.setFillCMYKColor, OPS.setFillColor, OPS.setFillColorN]);
const NOT_OUTLINE = new Set<number>([OPS.beginText, OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintFormXObjectBegin, OPS.shadingFill, ...FILL_COLOUR]);

/**
 * A text's outline effect: right after the words end, a saved group that sets a stroke colour and only strokes
 * the letters as paths (Canva's "outline" text). With the words left out of the art, the outline would stay behind
 * as hollow letters, so these steps are left out too. The filter is asked about each step in order, on the list
 * pdf.js draws from (which can arrive in parts), and answers whether to leave the step out.
 */
export function textOutlineFilter(): (k: number, fnArray: number[]) => boolean {
  let depth = 0;
  const isOutline = (fnArray: number[], k: number) => {
    let d = 0, paths = 0, stroke = false;
    for (let j = k; j < fnArray.length; j++) {
      const f = fnArray[j]!;
      if (f === OPS.save) d++;
      else if (f === OPS.restore && --d === 0) return stroke && paths >= 2;
      else if (NOT_OUTLINE.has(f)) return false;
      else if (STROKE_COLOUR.has(f)) stroke = true;
      else if (f === OPS.constructPath) paths++;
    }
    // The group is not all here yet: decide from its start.
    return stroke;
  };
  return (k, fnArray) => {
    const f = fnArray[k]!;
    if (depth > 0) {
      if (f === OPS.save) depth++;
      else if (f === OPS.restore) depth--;
      return true;
    }
    if (f === OPS.save && fnArray[k - 1] === OPS.endText && isOutline(fnArray, k)) { depth = 1; return true; }
    return false;
  };
}

export type PdfDoc = {
  sheets: number;
  /**
   * The sheet drawn by pdf.js with its letters, their outline effects and the given pictures (by `seq`) left out: shapes, colour fills,
   * gradients and pictures, as the designer's tool exported them. Raw RGBA.
   */
  render: (index: number, plan: RenderPlan, skipImages: Set<number>) => Promise<Pixels>;
  sheet: (index: number) => Promise<PdfSheet>;
  pixels: (index: number, name: string) => Promise<Pixels | null>;
  close: () => Promise<void>;
};

export async function openPdf(data: Uint8Array): Promise<PdfDoc> {
  let doc;
  const task = getDocument({ data, verbosity: 0, isOffscreenCanvasSupported: false, isImageDecoderSupported: false, useSystemFonts: false, disableFontFace: true, fontExtraProperties: true });
  try {
    doc = await task.promise;
  } catch (e) {
    await task.destroy();
    throw new Error(`This file is not a PDF that can be read (${e instanceof Error ? e.message : String(e)}).`);
  }
  const pages = new Map<number, Awaited<ReturnType<typeof doc.getPage>>>();
  const page = async (i: number) => { let p = pages.get(i); if (!p) { p = await doc.getPage(i + 1); pages.set(i, p); } return p; };
  return {
    sheets: doc.numPages,
    sheet: async (i) => readSheet(i, await page(i)),
    pixels: async (i, name) => {
      const p = await page(i);
      const o = await new Promise<{ width: number; height: number; kind?: number; data?: Uint8ClampedArray } | null>((res) => {
        try { p.objs.get(name, (v: unknown) => res(v as never)); } catch { res(null); }
      });
      if (!o?.data) return null;
      if (o.kind === 1) {
        // One bit per pixel, rows padded to whole bytes: spread to 8-bit grey.
        const out = Buffer.alloc(o.width * o.height);
        const row = (o.width + 7) >> 3;
        for (let y = 0; y < o.height; y++) for (let x = 0; x < o.width; x++) out[y * o.width + x] = (o.data[y * row + (x >> 3)]! >> (7 - (x & 7))) & 1 ? 255 : 0;
        return { width: o.width, height: o.height, channels: 1, data: out };
      }
      const channels = o.kind === 3 ? 4 : 3;
      if (o.data.length !== o.width * o.height * channels) return null;
      return { width: o.width, height: o.height, channels, data: Buffer.from(o.data.buffer, o.data.byteOffset, o.data.length) };
    },
    render: async (i, plan, skip) => {
      const p = await page(i);
      const factory = (doc as unknown as { canvasFactory: { create: (w: number, h: number) => { canvas: unknown; context: { getImageData: (x: number, y: number, w: number, h: number) => { data: Uint8ClampedArray } } }; destroy: (c: unknown) => void } }).canvasFactory;
      const made = factory.create(plan.width, plan.height);
      const viewport = p.getViewport({ scale: plan.scale, offsetX: plan.offsetX, offsetY: plan.offsetY });
      // The filter is asked about each step in order; count the pictures as they come.
      let seq = -1, last = -1;
      const outline = textOutlineFilter();
      await p.render({
        canvasContext: made.context as never, canvas: made.canvas as never, viewport, background: "#ffffff",
        operationsFilter: (k: number, ol: { fnArray: number[]; argsArray: unknown[] }) => {
          const fn = ol.fnArray[k]!;
          if (outline(k, ol.fnArray) || TEXT_OPS.has(fn)) return false;
          if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
            if (k > last) { seq++; last = k; }
            return !skip.has(seq);
          }
          return true;
        },
      } as never).promise;
      const data = made.context.getImageData(0, 0, plan.width, plan.height).data;
      const out = { width: plan.width, height: plan.height, channels: 4 as const, data: Buffer.from(data.buffer, data.byteOffset, data.length) };
      factory.destroy(made);
      return out;
    },
    close: async () => { for (const p of pages.values()) p.cleanup(); await task.destroy(); },
  };
}

type State = { ctm: M; fill: string; alpha: number; clip: Rect | null };

async function readSheet(index: number, page: { view: number[]; getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[] }>; commonObjs: { has: (k: string) => boolean; get: (k: string) => unknown }; objs: { get: (k: string, cb: (v: unknown) => void) => void } }): Promise<PdfSheet> {
  const [vx0 = 0, vy0 = 0, vx1 = 0, vy1 = 0] = page.view;
  const W = vx1 - vx0, H = vy1 - vy0;
  // PDF space (origin bottom-left of the media box) to sheet points from the top-left.
  const toSheet = (x: number, y: number) => [x - vx0, vy1 - y] as const;
  const { fnArray, argsArray } = await page.getOperatorList();

  const images: PdfImage[] = [];
  const glyphs: PdfGlyph[] = [];
  let s: State = { ctm: [1, 0, 0, 1, 0, 0], fill: "#000000", alpha: 1, clip: null };
  const stack: State[] = [];
  // Marked content: each level's tag, MCID and whether it is an Artifact.
  const marks: { tag: string | null; mcid: number | null; artifact: boolean }[] = [];
  // pdf.js 6 sends a clip just before the path it clips.
  let clipNext = false;
  let tm: M = [1, 0, 0, 1, 0, 0], tlm: M = [1, 0, 0, 1, 0, 0];
  let font: Font | null = null, size = 0, mode = 0, leading = 0, cs = 0, ws = 0, hs = 1, rise = 0;
  let order = 0, seq = 0;
  const fonts = new Map<string, Font | null>();
  const fontOf = (key: string) => {
    if (!fonts.has(key)) fonts.set(key, page.commonObjs.has(key) ? (page.commonObjs.get(key) as Font) : null);
    return fonts.get(key)!;
  };
  // The innermost decisive mark wins: Canva puts tagged words and figures inside Artifact groups of the page.
  const decisive = () => { for (let k = marks.length - 1; k >= 0; k--) if (marks[k]!.artifact || marks[k]!.mcid != null) return marks[k]!; return null; };
  const inArtifact = () => !!decisive()?.artifact;
  const mcid = () => { const m = decisive(); return m && !m.artifact ? { mcid: m.mcid, tag: m.tag } : { mcid: null, tag: null }; };
  const inFigure = () => decisive()?.tag === "Figure";
  const moveTo = (m: M) => { tlm = m; tm = [...m] as M; };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]!;
    const a = (argsArray[i] ?? []) as unknown[];
    switch (fn) {
      case OPS.save: case OPS.beginGroup: stack.push({ ...s, ctm: [...s.ctm] as M }); break;
      case OPS.restore: case OPS.endGroup: s = stack.pop() ?? s; break;
      case OPS.paintFormXObjectBegin: {
        stack.push({ ...s, ctm: [...s.ctm] as M });
        const m = a[0] as number[] | null | undefined;
        if (m && m.length === 6) s.ctm = mul(s.ctm, Array.from(m) as M);
        break;
      }
      case OPS.paintFormXObjectEnd: s = stack.pop() ?? s; break;
      case OPS.transform: s.ctm = mul(s.ctm, (a.length === 1 ? Array.from(a[0] as number[]) : a) as M); break;
      case OPS.setFillRGBColor: s.fill = hex(a.length === 1 ? a[0] : a); break;
      case OPS.setFillGray: s.fill = gray(a[0] as number); break;
      case OPS.setFillCMYKColor: { const [c, m, y, k] = (a.length === 1 ? Array.from(a[0] as number[]) : a) as number[]; s.fill = cmyk(c!, m!, y!, k!); break; }
      case OPS.setGState:
        for (const [k, v] of (a[0] ?? []) as [string, unknown][]) if (k === "ca" && typeof v === "number") s.alpha = v;
        break;
      case OPS.beginMarkedContent: case OPS.beginMarkedContentProps: {
        const tag = typeof a[0] === "string" ? a[0] : ((a[0] as { name?: string } | null)?.name ?? null);
        const p = a[1];
        const id = typeof p === "number" ? p : typeof p === "object" && p && typeof (p as { mcid?: unknown }).mcid === "number" ? (p as { mcid: number }).mcid : null;
        marks.push({ tag, mcid: id, artifact: tag === "Artifact" });
        break;
      }
      case OPS.endMarkedContent: marks.pop(); break;
      case OPS.constructPath: {
        // pdf.js passes the path's bounding box; enough for the rectangular clips designers' tools write.
        const mm = (a[2] ?? null) as ArrayLike<number> | null;
        if (mm && mm.length === 4) {
          const [ax, ay] = apply(s.ctm, mm[0]!, mm[1]!), [bx, by] = apply(s.ctm, mm[2]!, mm[3]!);
          const [x0, y0] = toSheet(Math.min(ax, bx), Math.max(ay, by)), [x1, y1] = toSheet(Math.max(ax, bx), Math.min(ay, by));
          if (clipNext) s.clip = intersect(s.clip, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
        }
        clipNext = false;
        break;
      }
      case OPS.clip: case OPS.eoClip: clipNext = true; break;
      case OPS.paintImageXObject: case OPS.paintImageMaskXObject: case OPS.paintInlineImageXObject: {
        const m = s.ctm;
        // The unit square's corners: a mirrored picture has a negative width or height.
        const [px0, py0] = toSheet(Math.min(m[4], m[4] + m[0]), Math.max(m[5], m[5] + m[3]));
        const name = typeof a[0] === "string" ? a[0] : `inline-${order}`;
        let w = 0, h = 0, kind = 0;
        if (fn === OPS.paintImageXObject) {
          const o = await new Promise<{ width: number; height: number; kind?: number } | null>((res) => { try { page.objs.get(name, (v) => res(v as never)); } catch { res(null); } });
          w = o?.width ?? 0; h = o?.height ?? 0; kind = o?.kind ?? 0;
        } else if (fn === OPS.paintInlineImageXObject) { const o = a[0] as { width: number; height: number; kind?: number }; w = o.width; h = o.height; kind = o.kind ?? 0; }
        if (fn === OPS.paintImageMaskXObject) break; // a stencil (a shape filled with colour): not a picture
        images.push({ name, seq: seq++, order: order++, widthPx: w, heightPx: h, rect: { x: px0, y: py0, w: Math.abs(m[0]), h: Math.abs(m[3]) }, clip: s.clip, alpha: s.alpha, hasAlpha: kind === 3, figure: inFigure(), artifact: inArtifact(), skewed: isSkewed(m) });
        break;
      }
      case OPS.beginText: tm = [1, 0, 0, 1, 0, 0]; tlm = [1, 0, 0, 1, 0, 0]; break;
      case OPS.setFont: font = fontOf(a[0] as string); size = a[1] as number; break;
      case OPS.setTextRenderingMode: mode = a[0] as number; break;
      case OPS.setCharSpacing: cs = a[0] as number; break;
      case OPS.setWordSpacing: ws = a[0] as number; break;
      case OPS.setHScale: hs = (a[0] as number) / 100; break;
      case OPS.setLeading: leading = a[0] as number; break;
      case OPS.setTextRise: rise = a[0] as number; break;
      case OPS.setTextMatrix: moveTo((a.length === 1 ? Array.from(a[0] as number[]) : a) as M); break;
      case OPS.moveText: moveTo(mul(tlm, [1, 0, 0, 1, a[0] as number, a[1] as number])); break;
      case OPS.setLeadingMoveText: leading = -(a[1] as number); moveTo(mul(tlm, [1, 0, 0, 1, a[0] as number, a[1] as number])); break;
      case OPS.nextLine: moveTo(mul(tlm, [1, 0, 0, 1, 0, -leading])); break;
      case OPS.nextLineShowText: case OPS.nextLineSetSpacingShowText: case OPS.showText: case OPS.showSpacedText: {
        if (fn === OPS.nextLineSetSpacingShowText) { ws = a[0] as number; cs = a[1] as number; }
        if (fn !== OPS.showText && fn !== OPS.showSpacedText) moveTo(mul(tlm, [1, 0, 0, 1, 0, -leading]));
        const items = (fn === OPS.showText || fn === OPS.showSpacedText ? a[0] : a[a.length - 1]) as ({ unicode: string; width: number; isSpace?: boolean } | number)[] | undefined;
        if (!Array.isArray(items) || !font) break;
        const fm = font.fontMatrix?.[0] ?? 0.001;
        const name = (font.name ?? font.loadedName ?? "Unknown").replace(/^[A-Z]{6}\+/, "");
        const art = inArtifact();
        const { mcid: id, tag } = mcid();
        for (const g of items) {
          if (typeof g === "number") { tm = mul(tm, [1, 0, 0, 1, (-g / 1000) * size * hs, 0]); continue; }
          const adv = (g.width * fm * size + cs + (g.isSpace ? ws : 0)) * hs;
          const m = mul(s.ctm, mul(tm, [1, 0, 0, 1, 0, rise]));
          const scale = Math.hypot(m[2], m[3]);
          const [x0, y0] = toSheet(m[4], m[5]);
          const end = apply(mul(s.ctm, mul(tm, [1, 0, 0, 1, adv, rise])), 0, 0);
          const [x1] = toSheet(end[0], end[1]);
          glyphs.push({ order: order++, text: g.unicode, font: name, sizePt: size * scale, color: s.fill, alpha: s.alpha, mode, x: x0, y: y0, w: x1 - x0,
            ascent: font.ascent ?? 0.8, descent: Math.abs(font.descent ?? -0.2), artifact: art, mcid: id, tag, skewed: isSkewed(m) });
          tm = mul(tm, [1, 0, 0, 1, adv, 0]);
        }
        break;
      }
    }
  }
  return { index, widthPt: W, heightPt: H, images, glyphs };
}
