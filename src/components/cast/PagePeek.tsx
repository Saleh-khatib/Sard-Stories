"use client";

import { X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import { fadeScale, tween } from "@/lib/motion";
import { Button } from "../ui";
import type { Head, Page } from "./data";
import { previewUrl } from "../scenes/data";

/** The whole page with the head outlined, to tell look-alike characters apart by their scene. */
export function PagePeek({ page, head, onClose }: { page: Page; head: Head; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); back?.focus(); };
  }, [onClose]);
  const [x0, y0, x1, y1] = head.box;
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <motion.div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={tween("fast")} onClick={onClose}>
      <motion.div role="dialog" aria-modal="true" aria-label={`Page ${page.number}`} variants={fadeScale} initial="hidden" animate="show" exit="exit" className="flex max-h-full w-full max-w-4xl flex-col gap-3 rounded-2xl border border-line bg-surface p-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="text-lg">Page {page.number}</h2>
          <Button ref={close} size="sm" variant="ghost" icon={X} onClick={onClose}>Close</Button>
        </div>
        <div className="relative mx-auto min-h-0 overflow-hidden rounded-xl bg-stage" style={{ aspectRatio: `${page.width} / ${page.height}`, maxHeight: "calc(100dvh - 9rem)" }}>
          <img src={previewUrl(page.url, 2000)} alt={`Page ${page.number}`} className="size-full object-contain" />
          <span className="absolute rounded-md border-[3px] border-[var(--crop-box)] shadow-[0_0_0_9999px_rgb(0_0_0/0.35)]" style={{ left: pct(x0, page.width), top: pct(y0, page.height), width: pct(x1 - x0, page.width), height: pct(y1 - y0, page.height) }} aria-hidden />
        </div>
      </motion.div>
    </motion.div>
  );
}
