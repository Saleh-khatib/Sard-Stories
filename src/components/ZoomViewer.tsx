"use client";

import { Columns2, Eye, Maximize2, X, ZoomIn, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { press, tween } from "@/lib/motion";
import { Kbd, cn } from "./ui";

interface Props {
  src: string;
  label?: string;
  /** The original, to compare against: flip between them or split the view. */
  compareSrc?: string;
  onClose: () => void;
}

type Mode = "result" | "original" | "split";

/** A control on the dark viewer. The pressed one is filled; the others are quiet. */
function Tool({ on, icon: Icon, onClick, children, label }: { on?: boolean; icon?: LucideIcon; onClick: () => void; children?: ReactNode; label?: string }) {
  return (
    <motion.button type="button" whileTap={press.whileTap} transition={press.transition} onClick={onClick} aria-pressed={on} aria-label={label}
      className={cn("inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors md:pointer-fine:h-9", on ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20")}>
      {Icon && <Icon className="size-4" aria-hidden />}{children}
    </motion.button>
  );
}

/**
 * Full-screen viewer: fit, 100% and up to 400% zoom, drag to pan, Ctrl/Cmd + wheel to zoom.
 * With an original: O flips between them, S splits the view with a handle to drag (or the slider, by keyboard).
 */
export function ZoomViewer({ src, label, compareSrc, onClose }: Props) {
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [mode, setMode] = useState<Mode>(compareSrc ? "split" : "result");
  const [split, setSplit] = useState(50);
  const [natural, setNatural] = useState<[number, number] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; sl: number; st: number } | null>(null);
  const splitting = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (!compareSrc || (e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key.toLowerCase() === "o") setMode((m) => (m === "original" ? "result" : "original"));
      if (e.key.toLowerCase() === "s") setMode((m) => (m === "split" ? "result" : "split"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, compareSrc]);

  const showOriginal = mode === "original" && !!compareSrc;
  const style: React.CSSProperties =
    zoom === "fit" || !natural
      ? { maxWidth: "100%", maxHeight: "calc(100dvh - 9rem)", objectFit: "contain" }
      : { width: natural[0] * zoom, maxWidth: "none", height: "auto", imageRendering: zoom >= 2 ? "pixelated" : "auto" };

  const moveSplit = (clientX: number) => {
    const r = frame.current?.getBoundingClientRect();
    if (r) setSplit(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  };

  return (
    <motion.div role="dialog" aria-modal="true" aria-label={label ?? "Image viewer"} className="fixed inset-0 z-50 flex flex-col bg-black/90 text-white" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={tween("fast")}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
        <span className="mr-1 max-w-[50vw] truncate font-medium">{label}</span>
        {natural && <span className="text-xs tabular-nums text-white/60">{natural[0]}×{natural[1]} px</span>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {compareSrc && (
            <>
              <Tool on={mode === "split"} icon={Columns2} onClick={() => setMode((m) => (m === "split" ? "result" : "split"))}>Split <Kbd>S</Kbd></Tool>
              <Tool on={mode === "original"} icon={Eye} onClick={() => setMode((m) => (m === "original" ? "result" : "original"))}>Original <Kbd>O</Kbd></Tool>
              {mode === "split" && (
                <label className="flex min-h-11 items-center gap-2 px-1 text-xs text-white/70">Split
                  <input type="range" min={0} max={100} value={Math.round(split)} onChange={(e) => setSplit(Number(e.target.value))} className="h-11 w-24 cursor-pointer accent-white" />
                </label>
              )}
              <span className="mx-1 h-6 w-px bg-white/20" aria-hidden />
            </>
          )}
          <Tool on={zoom === "fit"} icon={Maximize2} onClick={() => setZoom("fit")}>Fit</Tool>
          {([1, 2, 4] as const).map((z) => <Tool key={z} on={zoom === z} icon={z === 1 ? ZoomIn : undefined} onClick={() => setZoom(z)}>{z * 100}%</Tool>)}
          <Tool icon={X} onClick={onClose} label="Close viewer">Close</Tool>
        </div>
      </div>
      <div
        ref={box}
        className={cn("flex-1 overflow-auto", zoom === "fit" ? "flex items-center justify-center p-4" : "cursor-grab active:cursor-grabbing")}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          setZoom((z) => Math.min(8, Math.max(0.25, (z === "fit" ? 1 : z) * (e.deltaY < 0 ? 1.15 : 0.87))));
        }}
        onPointerDown={(e) => {
          if (!box.current) return;
          // In split view at fit size, dragging moves the split; zoomed in, dragging pans.
          if (mode === "split" && zoom === "fit") { splitting.current = true; moveSplit(e.clientX); box.current.setPointerCapture(e.pointerId); return; }
          if (zoom === "fit") return;
          drag.current = { x: e.clientX, y: e.clientY, sl: box.current.scrollLeft, st: box.current.scrollTop };
          box.current.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (splitting.current) return moveSplit(e.clientX);
          if (!drag.current || !box.current) return;
          box.current.scrollLeft = drag.current.sl - (e.clientX - drag.current.x);
          box.current.scrollTop = drag.current.st - (e.clientY - drag.current.y);
        }}
        onPointerUp={() => { drag.current = null; splitting.current = false; }}
      >
        <div ref={frame} className={cn("relative inline-block", mode === "split" && zoom === "fit" && "cursor-ew-resize")}>
          {mode === "split" && compareSrc && <img src={compareSrc} alt="" aria-hidden className="absolute inset-0 size-full" style={{ imageRendering: style.imageRendering }} draggable={false} />}
          <motion.img
            key={showOriginal ? "original" : "result"} initial={{ opacity: 0.6 }} animate={{ opacity: 1 }} transition={tween("fast")}
            src={showOriginal ? compareSrc : src} alt={label ?? ""} draggable={false}
            style={{ ...style, display: "block", clipPath: mode === "split" ? `inset(0 0 0 ${split}%)` : undefined }}
            onLoad={(e) => { if (!showOriginal) setNatural([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight]); }}
          />
          {mode === "split" && (
            <>
              <span className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]" style={{ left: `${split}%` }} aria-hidden />
              <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/70 px-2 py-0.5 text-xs font-medium">Original</span>
              <span className="pointer-events-none absolute right-2 top-2 rounded-md bg-black/70 px-2 py-0.5 text-xs font-medium">Result</span>
            </>
          )}
        </div>
      </div>
      <div className="px-4 py-2 text-center text-xs text-white/60">{mode === "split" && zoom === "fit" ? "Drag across the image to move the split" : "Drag to pan"} · Ctrl/⌘ + wheel to zoom · Esc to close</div>
    </motion.div>
  );
}
