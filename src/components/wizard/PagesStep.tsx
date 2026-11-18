"use client";

import { ArrowLeft, ArrowRight, ImagePlus, Replace, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { listItem } from "@/lib/motion";
import { previewUrl } from "../scenes/data";
import { Button, IconButton, cn } from "../ui";
import type { StepProps } from "./Wizard";

/**
 * The pages, in reading order. Add PNGs (button or drop), drag a page to move it (or use its arrows), replace or
 * delete one. Every change saves at once.
 */
export function PagesStep({ draft, actions, advance, setError }: StepProps) {
  const pages = draft?.pages ?? [];
  const [order, setOrder] = useState(pages.map((p) => p.id));
  const [over, setOver] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const add = useRef<HTMLInputElement>(null);
  useEffect(() => setOrder((draft?.pages ?? []).map((p) => p.id)), [draft]);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  const addFiles = (list: FileList | File[] | null) => {
    const files = Array.from(list ?? []).filter((f) => f.type === "image/png" || f.name.toLowerCase().endsWith(".png"));
    if (!files.length) return setError("Pages must be PNG images.");
    setError(null);
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    actions.addPages.mutate(files, { onError: fail });
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id!);
    setOrder(next);
    actions.reorder.mutate(next, { onError: (e) => { setOrder(pages.map((p) => p.id)); fail(e); } });
  };

  return (
    <div className="grid gap-6">
      <div
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}
        className={cn("grid place-items-center gap-2 rounded-2xl border-2 border-dashed px-6 py-8 text-center transition-colors", over ? "border-brand bg-brand/10" : "border-line")}
      >
        <ImagePlus className="size-7 text-mute" aria-hidden />
        <p className="text-sm text-mute">Drop the page PNGs here, or</p>
        <Button variant="secondary" icon={ImagePlus} loading={actions.addPages.isPending} onClick={() => add.current?.click()}>Choose pages</Button>
        <input ref={add} type="file" accept="image/png" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
        <p className="text-xs text-mute">Named in reading order (p01.png, p02.png…) they arrive in that order.</p>
      </div>

      {order.length > 0 && (
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5" aria-label="Pages in reading order">
          <AnimatePresence initial={false}>
            {order.map((id, i) => {
              const p = byId.get(id);
              if (!p) return null;
              return (
                <motion.li key={id} layout="position" variants={listItem} initial="hidden" animate="show" exit="exit">
                  <div draggable onDragStart={(e) => { setDragging(id); e.dataTransfer.setData("text/plain", id); e.dataTransfer.effectAllowed = "move"; }}
                    onDragOver={(e) => { if (dragging) e.preventDefault(); }}
                    onDrop={(e) => { e.preventDefault(); if (dragging) move(order.indexOf(dragging), i); setDragging(null); }}
                    onDragEnd={() => setDragging(null)}
                    className={cn("group relative grid gap-1.5 rounded-xl border bg-surface p-1.5 cursor-grab active:cursor-grabbing", dragging === id ? "border-brand opacity-60" : "border-line")}>
                  <img src={previewUrl(p.url, 240)} alt={`Page ${i + 1}`} draggable={false} className="aspect-square w-full rounded-lg bg-stage object-contain" />
                  <div className="flex items-center justify-between px-1">
                    <span className="text-sm font-medium tabular-nums">{i + 1}</span>
                    <span className="flex">
                      <IconButton icon={ArrowLeft} label={`Move page ${i + 1} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)} />
                      <IconButton icon={ArrowRight} label={`Move page ${i + 1} later`} disabled={i === order.length - 1} onClick={() => move(i, i + 1)} />
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-1">
                    <label className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-mute hover:bg-soft hover:text-ink md:pointer-fine:min-h-9">
                      <Replace className="size-3.5" aria-hidden />Replace
                      <input type="file" accept="image/png" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) actions.replacePage.mutate({ pageId: id, file: f }, { onSuccess: (r) => setError(r.keptZones ? null : `Page ${i + 1} is a new size, so its character zones were cleared. Map it again.`), onError: fail }); }} />
                    </label>
                    {armed === id ? (
                      <span className="flex gap-1" role="alert">
                        <Button size="sm" variant="danger" onClick={() => { setArmed(null); actions.deletePage.mutate(id, { onError: fail }); }}>Delete</Button>
                        <Button size="sm" variant="ghost" onClick={() => setArmed(null)}>Keep</Button>
                      </span>
                    ) : <IconButton icon={Trash2} label={`Delete page ${i + 1}`} onClick={() => setArmed(id)} className="hover:!text-bad" />}
                  </div>
                  </div>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
      )}

      <div className="grid justify-items-center gap-2">
        <Button size="lg" icon={ArrowRight} disabled={!order.length} onClick={() => void advance()} className="px-10">Continue with {order.length} {order.length === 1 ? "page" : "pages"}</Button>
        {!order.length && <p className="text-sm text-mute">Add at least one page.</p>}
      </div>
    </div>
  );
}
