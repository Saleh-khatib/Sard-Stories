"use client";

import type Konva from "konva";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Circle, Image as KImage, Layer, Rect, Stage } from "react-konva";
import { Button } from "../ui";
import { readToken } from "@/lib/colors";
import { drawStroke, type Pt, type Tool } from "./mask";

export interface OtherMask {
  id: string;
  canvas: HTMLCanvasElement;
}

interface Props {
  sceneUrl: string;
  width: number;
  height: number;
  tool: Tool;
  brushSize: number;
  maskCanvas: HTMLCanvasElement;
  maskVersion: number;
  others: OtherMask[];
  cropBox: { left: number; top: number; width: number; height: number } | null;
  busy: boolean;
  onStroke: (pts: Pt[], erase: boolean) => void;
  onRect: (r: { x: number; y: number; w: number; h: number }) => void;
  onPoint: (p: { x: number; y: number }) => void;
}

function useImage(url: string): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    setImg(null);
    const i = new window.Image();
    i.onload = () => setImg(i);
    i.src = url;
  }, [url]);
  return img;
}

export default function TagCanvas({ sceneUrl, width, height, tool, brushSize, maskCanvas, maskVersion, others, cropBox, busy, onStroke, onRect, onPoint }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const maskNode = useRef<Konva.Image>(null);
  const image = useImage(sceneUrl);
  const [size, setSize] = useState({ w: 800, h: 560 });
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [rectDraft, setRectDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [space, setSpace] = useState(false);
  // Canvas needs resolved colours; read the tokens once per mount.
  const ink = useMemo(() => ({ mask: readToken("--mask", "#ff3b30"), maskFill: readToken("--mask-fill", "rgba(255,59,48,0.25)"), crop: readToken("--crop-box", "#2563eb"), light: readToken("--tool-light", "#ffffff"), shadow: readToken("--tool-shadow", "#000000") }), []);
  const drag = useRef<{ mode: "pan" | "stroke" | "rect"; sx: number; sy: number; vx: number; vy: number; pts: Pt[]; erase: boolean; moved: boolean } | null>(null);

  const fit = useCallback(() => {
    const s = Math.min(size.w / width, size.h / height) * 0.97;
    setView({ scale: s, x: (size.w - width * s) / 2, y: (size.h - height * s) / 2 });
  }, [size, width, height]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: Math.max(360, el.clientHeight) }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: Math.max(360, el.clientHeight) });
    return () => ro.disconnect();
  }, []);
  useEffect(() => { fit(); }, [fit, sceneUrl]);
  useEffect(() => { maskNode.current?.getLayer()?.batchDraw(); }, [maskVersion]);

  useEffect(() => {
    const typing = (e: KeyboardEvent) => ["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement).tagName);
    const down = (e: KeyboardEvent) => { if (e.code === "Space" && !typing(e)) { e.preventDefault(); setSpace(true); } };
    const up = (e: KeyboardEvent) => { if (e.code === "Space") setSpace(false); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  const toScene = (): Pt | null => {
    const p = stageRef.current?.getPointerPosition();
    return p ? [(p.x - view.x) / view.scale, (p.y - view.y) / view.scale] : null;
  };
  const clampPt = (p: Pt): Pt => [Math.max(0, Math.min(width, p[0])), Math.max(0, Math.min(height, p[1]))];

  const zoomAt = (factor: number, px: number, py: number) =>
    setView((v) => {
      const s = Math.max(0.05, Math.min(12, v.scale * factor));
      const k = s / v.scale;
      return { scale: s, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    });

  const onDown = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    const button = "button" in e.evt ? e.evt.button : 0;
    const sp = stageRef.current?.getPointerPosition();
    if (!sp) return;
    const panning = tool === "pan" || space || button === 1;
    if (panning) { drag.current = { mode: "pan", sx: sp.x, sy: sp.y, vx: view.x, vy: view.y, pts: [], erase: false, moved: false }; return; }
    if (button !== 0 || busy) return;
    const p = toScene();
    if (!p) return;
    if (tool === "brush" || tool === "eraser") {
      const erase = tool === "eraser";
      const start = clampPt(p);
      drag.current = { mode: "stroke", sx: sp.x, sy: sp.y, vx: 0, vy: 0, pts: [start], erase, moved: false };
      drawStroke(maskCanvas.getContext("2d") as CanvasRenderingContext2D, [start], brushSize, erase);
      maskNode.current?.getLayer()?.batchDraw();
    } else if (tool === "rect") {
      drag.current = { mode: "rect", sx: p[0], sy: p[1], vx: 0, vy: 0, pts: [], erase: false, moved: false };
    } else if (tool === "ai") {
      drag.current = { mode: "stroke", sx: sp.x, sy: sp.y, vx: 0, vy: 0, pts: [], erase: false, moved: false };
    }
  };

  const onMove = () => {
    const sp = stageRef.current?.getPointerPosition();
    if (!sp) return;
    const p = toScene();
    if (p) setCursor(p);
    const d = drag.current;
    if (!d || !p) return;
    if (Math.hypot(sp.x - d.sx, sp.y - d.sy) > 3) d.moved = true;
    if (d.mode === "pan") setView((v) => ({ ...v, x: d.vx + (sp.x - d.sx), y: d.vy + (sp.y - d.sy) }));
    else if (d.mode === "stroke" && d.pts.length) {
      const last = d.pts[d.pts.length - 1] as Pt;
      const next = clampPt(p);
      d.pts.push(next);
      drawStroke(maskCanvas.getContext("2d") as CanvasRenderingContext2D, [last, next], brushSize, d.erase);
      maskNode.current?.getLayer()?.batchDraw();
    } else if (d.mode === "rect") {
      const [x0, y0] = clampPt([d.sx, d.sy]), [x1, y1] = clampPt(p);
      setRectDraft({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.mode === "stroke" && d.pts.length) onStroke(d.pts, d.erase);
    else if (d.mode === "stroke" && tool === "ai" && !d.moved) {
      const p = toScene();
      if (p) onPoint({ x: Math.max(0, Math.min(width, p[0])), y: Math.max(0, Math.min(height, p[1])) });
    } else if (d.mode === "rect" && rectDraft && rectDraft.w > 2 && rectDraft.h > 2) onRect(rectDraft);
    setRectDraft(null);
  };

  const cursorStyle = tool === "pan" || space ? "grab" : tool === "ai" ? "crosshair" : tool === "rect" ? "crosshair" : "none";

  return (
    <div ref={wrap} className="relative h-full min-h-[360px] w-full overflow-hidden rounded-2xl border border-line bg-[repeating-conic-gradient(var(--stage-alt)_0%_25%,var(--stage)_0%_50%)] bg-[length:24px_24px]" style={{ cursor: cursorStyle, touchAction: "none" }}>
      <Stage
        ref={stageRef}
        width={size.w}
        height={size.h}
        x={view.x}
        y={view.y}
        scaleX={view.scale}
        scaleY={view.scale}
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onTouchStart={onDown}
        onTouchMove={onMove}
        onTouchEnd={onUp}
        onMouseLeave={() => { setCursor(null); onUp(); }}
        onWheel={(e) => {
          e.evt.preventDefault();
          const sp = stageRef.current?.getPointerPosition();
          if (sp) zoomAt(e.evt.deltaY < 0 ? 1.12 : 1 / 1.12, sp.x, sp.y);
        }}
        onContextMenu={(e) => e.evt.preventDefault()}
      >
        <Layer listening={false}>{image && <KImage image={image} width={width} height={height} />}</Layer>
        <Layer listening={false} opacity={0.5}>
          {others.map((o) => <KImage key={o.id} image={o.canvas} width={width} height={height} />)}
        </Layer>
        <Layer listening={false} opacity={0.55}>
          <KImage ref={maskNode} image={maskCanvas} width={width} height={height} />
        </Layer>
        <Layer listening={false}>
          {cropBox && <Rect x={cropBox.left} y={cropBox.top} width={cropBox.width} height={cropBox.height} stroke={ink.crop} strokeWidth={2 / view.scale} dash={[10 / view.scale, 6 / view.scale]} />}
          {rectDraft && <Rect {...rectDraft} fill={ink.maskFill} stroke={ink.mask} strokeWidth={2 / view.scale} />}
          {cursor && (tool === "brush" || tool === "eraser") && !space && (
            <Circle x={cursor[0]} y={cursor[1]} radius={brushSize / 2} stroke={tool === "eraser" ? ink.light : ink.mask} strokeWidth={2 / view.scale} shadowColor={ink.shadow} shadowBlur={2} />
          )}
        </Layer>
      </Stage>

      {busy && <div className="absolute inset-0 grid place-items-center bg-black/25 text-sm font-medium text-white">Finding the outline…</div>}
      <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-full bg-surface p-1">
        <Button size="sm" variant="ghost" icon={ZoomOut} aria-label="Zoom out" className="size-9 !px-0" onClick={() => zoomAt(1 / 1.25, size.w / 2, size.h / 2)} />
        <span className="w-12 text-center text-xs font-semibold">{Math.round(view.scale * 100)}%</span>
        <Button size="sm" variant="ghost" icon={ZoomIn} aria-label="Zoom in" className="size-9 !px-0" onClick={() => zoomAt(1.25, size.w / 2, size.h / 2)} />
        <Button size="sm" variant="ghost" icon={Maximize2} aria-label="Fit to window" className="size-9 !px-0" onClick={fit} />
      </div>
    </div>
  );
}

