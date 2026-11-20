"use client";

import type Konva from "konva";
import { useEffect, useMemo, useRef, useState } from "react";
import { Image as KImage, Layer, Line, Rect, Stage, Text, Transformer } from "react-konva";
import { readToken } from "@/lib/colors";
import type { TextLook } from "@/settings/schema";
import type { Box } from "@/stories/book";
import { MM_PER_PT } from "@/stories/text-style";
import type { TextKit } from "../stories/text-layer";

export type CanvasBlock = {
  id: string;
  /** The words as they read, tokens filled in. */
  words: string;
  /** The text style's name. */
  style: string;
  /** The text's own look from a designer's PDF, over its style. */
  look?: TextLook | null;
  rtl: boolean;
  box: Box | null;
  /** Too close to the trim or the fold, across the fold, or not fitting its box. */
  bad: boolean;
};

type Props = {
  url: string;
  width: number;
  height: number;
  /** The fold of a spread (no width) or the cover's spine, in picture pixels; null on a single page. */
  middle: { x0: number; x1: number } | null;
  /** The safe margin in picture pixels, when the book has a page size. */
  safe: { mx: number; my: number } | null;
  blocks: CanvasBlock[];
  selected: string | null;
  onSelect: (id: string) => void;
  /** A new place for a block's box, in picture pixels. */
  onBox: (id: string, box: Box) => void;
  kit: TextKit;
  /** Picture pixels per printed millimetre, or null with no page size. */
  perMm: number | null;
  /** The tallest the page may be on screen, in CSS pixels. */
  maxHeight: number;
};

function useImage(url: string): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    let live = true;
    const i = new window.Image();
    i.src = url;
    void i.decode().then(() => { if (live) setImg(i); }, () => {});
    return () => { live = false; };
  }, [url]);
  return img;
}

/**
 * One page with its text boxes. Drag on the page to draw the selected text's box; drag a box to move it, its
 * handles to resize it. The trim's safe margin, the fold of a spread and the cover's spine are drawn dashed.
 */
export default function TextCanvas({ url, width, height, middle, safe, blocks, selected, onSelect, onBox, kit, perMm, maxHeight }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const tr = useRef<Konva.Transformer>(null);
  const nodes = useRef(new Map<string, Konva.Rect>());
  const [cw, setCw] = useState(0);
  const [draft, setDraft] = useState<Box | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const image = useImage(url);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCw(el.clientWidth));
    ro.observe(el);
    setCw(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const scale = Math.max(0.01, Math.min(cw / width, maxHeight / height));
  const sw = Math.round(width * scale), sh = Math.round(height * scale);

  const ink = useMemo(() => ({
    box: readToken("--text-box", "#0d9488"), on: readToken("--text-box-on", "#f59e0b"), bad: readToken("--text-box-bad", "#ff3b30"),
    guide: readToken("--crop-box", "#2563eb"), light: readToken("--tool-light", "#ffffff"), shadow: readToken("--tool-shadow", "#000000"),
  }), []);

  // The handles follow the selected box.
  useEffect(() => {
    const node = selected ? nodes.current.get(selected) : undefined;
    tr.current?.nodes(node ? [node] : []);
    tr.current?.getLayer()?.batchDraw();
  }, [selected, blocks, scale]);

  const toPic = (n: Konva.Node): Box => ({ x: n.x() / scale, y: n.y() / scale, w: (n.width() * n.scaleX()) / scale, h: (n.height() * n.scaleY()) / scale });
  const pointer = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const p = e.target.getStage()?.getPointerPosition();
    return p ? { x: Math.min(sw, Math.max(0, p.x)), y: Math.min(sh, Math.max(0, p.y)) } : null;
  };
  const onDown = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    // Only the page itself starts a new box; boxes and handles move and resize.
    if (!selected || (e.target !== e.target.getStage() && e.target.name() !== "page")) return;
    const p = pointer(e);
    if (p) { start.current = p; setDraft({ x: p.x, y: p.y, w: 0, h: 0 }); }
  };
  const onMove = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const s = start.current, p = pointer(e);
    if (s && p) setDraft({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
  };
  const onUp = () => {
    const d = draft;
    start.current = null;
    setDraft(null);
    // A click, not a drag, draws nothing.
    if (selected && d && d.w > 6 && d.h > 6) onBox(selected, { x: d.x / scale, y: d.y / scale, w: d.w / scale, h: d.h / scale });
  };

  const guide = { stroke: ink.guide, strokeWidth: 1.5, dash: [6, 5], listening: false };
  return (
    <div ref={wrap} className="w-full min-w-0">
      <div className="mx-auto overflow-hidden rounded-lg bg-stage" style={{ width: sw, height: sh, touchAction: "none" }}>
        <Stage width={sw} height={sh} onMouseDown={onDown} onTouchStart={onDown} onMouseMove={onMove} onTouchMove={onMove} onMouseUp={onUp} onTouchEnd={onUp}
          style={{ cursor: selected ? "crosshair" : "default" }}>
          <Layer>
            {image && <KImage name="page" image={image} width={sw} height={sh} />}
            {safe && <Rect {...guide} x={safe.mx * scale} y={safe.my * scale} width={sw - 2 * safe.mx * scale} height={sh - 2 * safe.my * scale} />}
            {middle && [...new Set([middle.x0, middle.x1])].map((x) => <Line key={`m${x}`} points={[x * scale, 0, x * scale, sh]} stroke={ink.light} strokeWidth={2} dash={[10, 6]} listening={false} shadowColor={ink.shadow} shadowBlur={2} />)}
            {middle && safe && [middle.x0 - safe.mx, middle.x1 + safe.mx].map((x) => <Line key={`s${x}`} {...guide} points={[x * scale, 0, x * scale, sh]} />)}
          </Layer>
          <Layer>
            {blocks.filter((b) => b.box).map((b) => {
              const x = b.box!.x * scale, y = b.box!.y * scale, w = b.box!.w * scale, h = b.box!.h * scale;
              const shownPerMm = perMm == null ? null : perMm * scale;
              const fit = kit.fit(b.words, { w, h }, b, shownPerMm);
              const st = fit.style;
              const glow = !st.glowPt ? 0 : shownPerMm == null ? (fit.size * st.glowPt) / st.sizePt : st.glowPt * MM_PER_PT * shownPerMm;
              return (
                <Text key={`t-${b.id}`} x={x} y={y} width={w} height={h} text={fit.lines.join("\n")} fontSize={fit.size} fontFamily={fit.family} lineHeight={st.lineHeight}
                  align={st.align} verticalAlign="middle" wrap="none" fill={st.color} listening={false} direction={b.rtl ? "rtl" : "ltr"}
                  shadowEnabled={glow > 0} shadowColor={st.glowColor} shadowBlur={glow * 2} shadowOpacity={1} />
              );
            })}
            {blocks.filter((b) => b.box).map((b) => {
              const on = b.id === selected;
              return (
                <Rect key={b.id} ref={(n) => { if (n) nodes.current.set(b.id, n); else nodes.current.delete(b.id); }}
                  x={b.box!.x * scale} y={b.box!.y * scale} width={b.box!.w * scale} height={b.box!.h * scale}
                  stroke={b.bad ? ink.bad : on ? ink.on : ink.box} strokeWidth={on ? 2.5 : 1.5} dash={on ? undefined : [4, 3]} fill="rgba(0,0,0,0.001)"
                  draggable={on} onMouseDown={() => onSelect(b.id)} onTouchStart={() => onSelect(b.id)}
                  dragBoundFunc={(p) => ({ x: Math.min(Math.max(0, p.x), sw - b.box!.w * scale), y: Math.min(Math.max(0, p.y), sh - b.box!.h * scale) })}
                  onDragEnd={(e) => onBox(b.id, toPic(e.target))}
                  onTransformEnd={(e) => { const n = e.target; const box = toPic(n); n.scaleX(1); n.scaleY(1); onBox(b.id, box); }} />
              );
            })}
            {draft && <Rect x={draft.x} y={draft.y} width={draft.w} height={draft.h} stroke={ink.on} strokeWidth={2} dash={[6, 4]} listening={false} />}
            <Transformer ref={tr} rotateEnabled={false} keepRatio={false} flipEnabled={false} anchorSize={10} borderStroke={ink.on} anchorStroke={ink.on}
              boundBoxFunc={(o, n) => (n.width < 12 || n.height < 12 || n.x < -1 || n.y < -1 || n.x + n.width > sw + 1 || n.y + n.height > sh + 1 ? o : n)} />
          </Layer>
        </Stage>
      </div>
    </div>
  );
}
