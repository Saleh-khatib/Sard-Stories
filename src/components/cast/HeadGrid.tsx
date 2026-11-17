"use client";

import { Check, MessageSquare } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { memo } from "react";
import { listItem } from "@/lib/motion";
import { cn } from "../ui";
import type { Head } from "./data";

type Props = {
  groups: { page: number; heads: Head[] }[];
  sel: Set<string>;
  colour: Map<string, string>;
  castName: (id: string | null) => string;
  onToggle: (id: string, shift: boolean) => void;
  /** Layout animation is skipped after a bulk change, so a big re-flow never stutters. */
  animate: boolean;
};

/** Every detected head, grouped under its page. Tagging, ignoring or clearing makes heads leave their filter in place. */
export function HeadGrid({ groups, sel, colour, castName, onToggle, animate }: Props) {
  return (
    <div className="grid gap-6">
      <AnimatePresence initial={false} mode="popLayout">
        {groups.map((g) => (
          <motion.section key={g.page} layout={animate ? "position" : false} variants={listItem} initial="hidden" animate="show" exit="exit" aria-labelledby={`page-${g.page}`}>
            <h3 id={`page-${g.page}`} className="mb-2 text-sm font-medium text-mute">
              Page {g.page} <span className="font-normal tabular-nums">· {g.heads.length} {g.heads.length === 1 ? "head" : "heads"}</span>
            </h3>
            <ul className="grid grid-cols-4 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(104px,1fr))] sm:gap-3">
              <AnimatePresence initial={false} mode="popLayout">
                {g.heads.map((h) => {
                  const c = h.castId ?? h.suggestedCastId;
                  return (
                    <Tile key={h.id} h={h} on={sel.has(h.id)} ring={c ? colour.get(c) ?? null : null} who={castName(c)} animate={animate} onToggle={onToggle} />
                  );
                })}
              </AnimatePresence>
            </ul>
          </motion.section>
        ))}
      </AnimatePresence>
    </div>
  );
}

const Tile = memo(function Tile({ h, on, ring, who, animate, onToggle }: { h: Head; on: boolean; ring: string | null; who: string; animate: boolean; onToggle: (id: string, shift: boolean) => void }) {
  const status = h.castId ? who : h.suggestedCastId ? `${who}? ${Math.round((h.suggestedScore ?? 0) * 100)}%` : h.ignored ? "Ignored" : "";
  const label = `Page ${h.page} head${h.castId ? `, tagged ${who}` : h.suggestedCastId ? `, suggested ${who}` : h.ignored ? ", ignored" : ""}${h.note ? `, comment: ${h.note}` : ""}`;
  return (
    <motion.li layout={animate ? "position" : false} variants={listItem} initial="hidden" animate="show" exit="exit">
      <button
        type="button"
        data-head={h.id}
        onClick={(e) => onToggle(h.id, e.shiftKey)}
        aria-pressed={on}
        aria-label={label}
        className={cn("relative block w-full rounded-xl p-1 text-left transition-colors", on ? "bg-accent/20 outline-2 outline-offset-1 outline-accent" : "hover:bg-soft")}
      >
        <span className="block overflow-hidden rounded-lg bg-stage" style={ring ? { boxShadow: `0 0 0 3px ${ring}` } : undefined}>
          <img src={h.cropUrl} alt="" loading="lazy" decoding="async" width={160} height={160} className={cn("aspect-square w-full object-contain", h.ignored && "opacity-35", h.suggestedCastId && !h.castId && "opacity-80")} />
        </span>
        <span className={cn("mt-1 block truncate px-0.5 text-xs", h.castId ? "font-medium text-ink" : "text-mute")}>{status || " "}</span>
        {h.suggestedCastId && !h.castId && <span className="absolute inset-1 rounded-lg border-2 border-dashed border-ink/40" aria-hidden />}
        {h.note && <span className="absolute left-2 top-2 grid size-6 place-items-center rounded-full bg-surface text-ink" aria-hidden><MessageSquare className="size-3.5" /></span>}
        {on && <span className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-brand text-on-brand" aria-hidden><Check className="size-4" /></span>}
      </button>
    </motion.li>
  );
});
