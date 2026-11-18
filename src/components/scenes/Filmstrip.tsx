"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn } from "../ui";
import { pageStatus, previewUrl, type PageRow, type SceneRow } from "./data";

export type Pick = { page: number } | { scene: string };

/** The story's pages (or the other scenes) in a scrolling strip. Status shows by icon and words, not colour alone. */
export function Filmstrip({ pages, others, picked, onPick }: { pages: PageRow[] | null; others: SceneRow[] | null; picked: Pick | null; onPick: (p: Pick) => void }) {
  const list = useRef<HTMLUListElement>(null);
  const key = picked ? ("page" in picked ? `p${picked.page}` : `s${picked.scene}`) : "";
  // Keep the picked page in view when it changes from the keyboard.
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-key="${key}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [key]);

  return (
    <ul ref={list} className="flex gap-2 overflow-x-auto pb-2" aria-label={pages ? "Pages" : "Scenes"}>
      {pages?.map((p) => {
        const s = pageStatus(p);
        const on = !!picked && "page" in picked && picked.page === p.number;
        return (
          <li key={p.pageId} data-key={`p${p.number}`} className="shrink-0">
            <button type="button" onClick={() => onPick({ page: p.number })} aria-current={on ? "page" : undefined}
              aria-label={`Page ${p.number}${s === "done" ? ", masked" : s === "todo" ? `, ${p.taggedHeads} tagged heads to mask` : ""}`}
              className={cn("block w-20 rounded-xl p-1 text-left transition-colors", on ? "bg-soft outline-2 outline-brand" : "hover:bg-soft/60")}>
              <span className="relative block overflow-hidden rounded-lg bg-stage">
                <img src={previewUrl(p.url, 160)} alt="" loading="lazy" decoding="async" width={72} height={72} className="aspect-square w-full object-contain" />
                {s !== "none" && (
                  <span className={cn("absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-surface", s === "done" ? "text-ok" : "text-warn")} aria-hidden>
                    {s === "done" ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-3.5" />}
                  </span>
                )}
              </span>
              <span className="mt-1 flex items-center justify-between px-0.5 text-xs">
                <span className="font-medium tabular-nums">p{p.number}</span>
                {s === "todo" && <span className="text-warn">to do</span>}
                {s === "done" && <span className="tabular-nums text-mute">{p.characters}</span>}
              </span>
            </button>
          </li>
        );
      })}
      {others?.map((s) => {
        const on = !!picked && "scene" in picked && picked.scene === s.id;
        return (
          <li key={s.id} data-key={`s${s.id}`} className="shrink-0">
            <button type="button" onClick={() => onPick({ scene: s.id })} aria-current={on ? "page" : undefined}
              className={cn("block w-28 rounded-xl p-1 text-left transition-colors", on ? "bg-soft outline-2 outline-brand" : "hover:bg-soft/60")}>
              <span className="block overflow-hidden rounded-lg bg-stage">
                {s.url && <img src={previewUrl(s.url, 224)} alt="" loading="lazy" decoding="async" width={104} height={70} className="aspect-[3/2] w-full object-contain" />}
              </span>
              <span className="mt-1 line-clamp-2 break-words px-0.5 text-xs font-medium" title={s.name}>{s.name}</span>
              <span className="block px-0.5 text-xs text-mute">{s.instances ? `${s.instances} tagged` : "needs tagging"}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
