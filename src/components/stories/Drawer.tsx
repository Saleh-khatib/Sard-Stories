"use client";

import { X } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, type ReactNode } from "react";
import { sheet, tween } from "@/lib/motion";
import { IconButton } from "../ui";

/**
 * A right-side sheet over the page, for looking at one story's history, versions or orders without leaving the Library.
 * Esc or the scrim closes it, and focus goes back to what opened it. Render inside <AnimatePresence>.
 */
export function Drawer({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); back?.focus?.(); };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50">
      <motion.div className="absolute inset-0 bg-black/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={tween("fast")} onClick={onClose} aria-hidden />
      <motion.aside role="dialog" aria-modal="true" aria-label={title} variants={sheet} initial="hidden" animate="show" exit="exit"
        className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col border-l border-line bg-surface shadow-pop">
        <header className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg">{title}</h2>
            {subtitle && <p className="truncate text-sm text-mute">{subtitle}</p>}
          </div>
          <IconButton ref={close} icon={X} label="Close" onClick={onClose} />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </motion.aside>
    </div>
  );
}
