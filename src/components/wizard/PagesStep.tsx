"use client";

import { AlertTriangle, ArrowLeft, ArrowRight, BookOpen, Crop, ImagePlus, Replace, Scissors, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { listItem } from "@/lib/motion";
import { bookPages, brokenSpreads, coverFront, regionOf, parsePageSize, pageSizeKey, pageSizeText, shapeOf, storyPageSize, type Layout, type PageSize } from "@/stories/book";
import { previewUrl } from "../scenes/data";
import { useCheck } from "../stories/data";
import { Button, Field, IconButton, Segmented, cn, fieldCls } from "../ui";
import type { DraftView } from "./data";
import { PdfImport } from "./PdfImport";
import type { StepProps } from "./Wizard";

type Pic = DraftView["pages"][number];
type Armed = { id: string; action: "delete" | "split" | "crop" } | null;

/**
 * The pages, in reading order, and the book they make. Choose the page size; each picture is a single page or a
 * spread across two facing pages (detected from its shape, changeable). Add PNGs (button or drop), drag a page to
 * move it (or use its arrows), replace, split, crop or delete one. Every change saves at once.
 */
export function PagesStep({ draft, options, actions, advance, setError, openBook }: StepProps) {
  const pages = useMemo(() => draft?.pages ?? [], [draft]);
  const check = useCheck(draft?.story.id ?? "");
  const [order, setOrder] = useState(pages.map((p) => p.id));
  const [over, setOver] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [armed, setArmed] = useState<Armed>(null);
  const add = useRef<HTMLInputElement>(null);
  useEffect(() => setOrder(pages.map((p) => p.id)), [pages]);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  const settings = draft?.story.settings;
  const size = settings ? storyPageSize(settings) : null;
  const rtl = settings?.readingDirection === "rtl";
  const aspect = size ? size.widthMm / size.heightMm : 1;
  const mapping = new Map((check.data?.pages ?? []).map((m) => [m.pageId, m]));
  // Book page numbers of each picture, in reading order.
  const ordered = order.map((id) => byId.get(id)).filter((p): p is Pic => !!p);
  const book = bookPages(ordered, rtl);
  const numbers = new Map<string, number[]>();
  for (const b of book) if (b.pageId) numbers.set(b.pageId, [...(numbers.get(b.pageId) ?? []), b.number]);
  const broken = new Set(brokenSpreads(ordered.map((p, i) => ({ ...p, number: i + 1 }))).map((b) => b.pageId));

  const addFiles = (list: FileList | File[] | null) => {
    const files = Array.from(list ?? []).filter((f) => f.type === "image/png" || f.name.toLowerCase().endsWith(".png"));
    if (!files.length) return setError("Pages must be PNG images.");
    setError(null);
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    actions.addPages.mutate(files, { onError: fail });
  };
  // The cover stays first: nothing moves before it, and it does not move.
  const coverId = pages.find((p) => p.layout === "cover")?.id ?? null;
  const firstFree = coverId ? 1 : 0;
  const move = (from: number, to: number) => {
    if (to < firstFree || to >= order.length || from === to || order[from] === coverId) return;
    const next = [...order];
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id!);
    setOrder(next);
    actions.reorder.mutate(next, { onError: (e) => { setOrder(pages.map((p) => p.id)); fail(e); } });
  };
  const confirm = () => {
    if (!armed) return;
    const { id, action } = armed;
    setArmed(null);
    if (action === "delete") actions.deletePage.mutate(id, { onError: fail });
    if (action === "split") actions.splitPage.mutate(id, { onError: fail });
    if (action === "crop") actions.cropPage.mutate(id, { onError: fail });
  };

  const spreads = ordered.filter((p) => p.layout === "spread").length;
  const front = settings ? coverFront(settings) : "right";
  const tileAspect = (l: Layout) => (size ? shapeOf(size, l) : l === "single" ? aspect : 2 * aspect);
  const firstLooksLikeCover = !coverId && ordered[0]?.layout === "spread";
  return (
    <div className="grid gap-6">
      <PageSizeField key={size ? pageSizeKey(size) : "none"} size={size} presets={options?.pageSizes ?? []} saving={actions.pageSize.isPending}
        onSave={(s) => actions.pageSize.mutate(s, { onError: fail })} />

      {coverId && settings && (
        <CoverFields front={front} spineMm={settings.spineMm} saving={actions.cover.isPending}
          onSave={(patch) => actions.cover.mutate(patch, { onError: fail })} />
      )}
      {firstLooksLikeCover && (
        <div className="flex flex-wrap items-center gap-3 text-sm" role="status">
          <BookOpen className="size-4 shrink-0 text-mute" aria-hidden />
          <span className="min-w-0 flex-1">Is picture 1 the back and front covers side by side? The cover is not split into book pages.</span>
          <Button size="sm" variant="secondary" loading={actions.layout.isPending} onClick={() => actions.layout.mutate({ pageId: ordered[0]!.id, layout: "cover" }, { onError: fail })}>Make it the cover</Button>
        </div>
      )}

      {draft && <PdfImport storyId={draft.story.id} pictures={pages.length} texts={draft.texts.length} onDone={() => actions.refresh()} />}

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
        <p className="text-xs text-mute">Named in reading order (p01.png, p02.png…) they arrive in that order. A picture twice as wide as a page becomes a spread.</p>
      </div>

      {ordered.length > 0 && (
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4" aria-label="Pages in reading order">
          <AnimatePresence initial={false}>
            {ordered.map((p, i) => {
              const id = p.id;
              const spread = p.layout === "spread";
              const cover = p.layout === "cover";
              const shape = cover ? "cover" : spread ? "spread" : "page";
              const m = mapping.get(id);
              const nums = numbers.get(id) ?? [];
              const zones = m?.zones ?? 0;
              const busy = (actions.splitPage.isPending && actions.splitPage.variables === id) || (actions.cropPage.isPending && actions.cropPage.variables === id);
              return (
                <motion.li key={id} layout="position" variants={listItem} initial="hidden" animate="show" exit="exit" className={cn((spread || cover) && "col-span-2")}>
                  <div draggable={!cover} onDragStart={(e) => { setDragging(id); e.dataTransfer.setData("text/plain", id); e.dataTransfer.effectAllowed = "move"; }}
                    onDragOver={(e) => { if (dragging) e.preventDefault(); }}
                    onDrop={(e) => { e.preventDefault(); if (dragging) move(order.indexOf(dragging), Math.max(i, firstFree)); setDragging(null); }}
                    onDragEnd={() => setDragging(null)}
                    className={cn("group relative grid gap-1.5 rounded-xl border bg-surface p-1.5", !cover && "cursor-grab active:cursor-grabbing", dragging === id ? "border-brand opacity-60" : "border-line")}>
                    <div className="relative overflow-hidden rounded-lg bg-stage" style={{ aspectRatio: String(tileAspect(p.layout)) }}>
                      <img src={previewUrl(p.url, spread || cover ? 640 : 320)} alt={cover ? "The cover" : `Page ${i + 1}`} draggable={false} className={cn("size-full", busy ? "opacity-40" : "", m?.fitsPage === false ? "object-contain" : "object-cover")} />
                      {(spread || cover) && <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 border-l border-dashed border-ink/50" aria-hidden />}
                      {cover && (["left", "right"] as const).map((h) => (
                        <span key={h} className={cn("absolute top-2 rounded-md bg-canvas/90 px-2 py-0.5 text-xs font-medium", h === "left" ? "left-2" : "right-2")}>{h === front ? "Front" : "Back"}</span>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-1 px-1">
                      <span className="text-sm font-medium tabular-nums">
                        {cover ? "Cover" : i + 1}
                        {nums.length > 0 && <span className="ml-1.5 font-mono text-xs font-normal text-mute">{nums.length > 1 ? `pp. ${nums.join("–")}` : `p. ${nums[0]}`}</span>}
                      </span>
                      <span className="flex">
                        <IconButton icon={ArrowLeft} label={cover ? "The cover stays first" : `Move page ${i + 1} earlier`} disabled={cover || i <= firstFree} onClick={() => move(i, i - 1)} />
                        <IconButton icon={ArrowRight} label={cover ? "The cover stays first" : `Move page ${i + 1} later`} disabled={cover || i === order.length - 1} onClick={() => move(i, i + 1)} />
                      </span>
                    </div>
                    <Segmented<Layout> id={`layout-${id}`} label={`Page ${i + 1} layout`} value={p.layout} className="w-full [&>button]:flex-1"
                      onChange={(v) => actions.layout.mutate({ pageId: id, layout: v }, { onError: fail })}
                      options={[{ value: "single", label: "Single" }, { value: "spread", label: "Spread" }, { value: "cover", label: "Cover" }]} />
                    {[
                      m?.fitsPage === false && `Not the shape of ${cover ? "the cover" : spread ? "a spread" : "a page"}: crop it, or print trims its edges.`,
                      broken.has(id) && "Falls across a page turn. Add or remove a single page before it.",
                    ].filter(Boolean).map((t) => (
                      <p key={String(t)} className="flex items-start gap-1.5 px-1 text-xs text-bad">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{t}
                      </p>
                    ))}
                    {armed?.id === id ? (
                      <div className="grid gap-1.5 px-1 text-xs" role="alert">
                        <p>{armed.action === "delete" ? `Delete page ${i + 1}?` : armed.action === "split" ? `Cut page ${i + 1} into two pages at the middle?` : `Trim ${cover ? "the cover" : `page ${i + 1}`} to the ${shape} shape?`}
                          {armed.action !== "delete" && zones > 0 && ` Its ${zones} ${zones === 1 ? "zone is" : "zones are"} cleared.`}</p>
                        <span className="flex gap-1">
                          <Button size="sm" variant={armed.action === "delete" ? "danger" : "secondary"} onClick={confirm}>{armed.action === "delete" ? "Delete" : armed.action === "split" ? "Split" : "Crop"}</Button>
                          <Button size="sm" variant="ghost" onClick={() => setArmed(null)}>Keep</Button>
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between px-1">
                        <label className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-mute hover:bg-soft hover:text-ink md:pointer-fine:min-h-9">
                          <Replace className="size-3.5" aria-hidden />Replace
                          <input type="file" accept="image/png" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) actions.replacePage.mutate({ pageId: id, file: f }, { onSuccess: (r) => setError(r.keptZones ? null : `Page ${i + 1} is a new size, so its character zones were cleared. Map it again.`), onError: fail }); }} />
                        </label>
                        <span className="flex">
                          {m?.fitsPage === false && <IconButton icon={Crop} label={`Crop ${cover ? "the cover" : `page ${i + 1}`} to the ${shape} shape`} onClick={() => setArmed({ id, action: "crop" })} />}
                          {!cover && <IconButton icon={Scissors} label={`Split page ${i + 1} into two pages`} onClick={() => setArmed({ id, action: "split" })} />}
                          <IconButton icon={Trash2} label={`Delete page ${i + 1}`} onClick={() => setArmed({ id, action: "delete" })} className="hover:!text-bad" />
                        </span>
                      </div>
                    )}
                  </div>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
      )}

      {ordered.length > 0 && <BookStrip pictures={ordered} rtl={rtl} aspect={aspect} broken={broken} onOpen={openBook} spreads={spreads} front={front} size={size} />}

      <div className="grid justify-items-center gap-2">
        <Button size="lg" icon={ArrowRight} disabled={!order.length} onClick={() => void advance()} className="px-10">Continue with {order.length} {order.length === 1 ? "picture" : "pictures"}</Button>
        {!order.length && <p className="text-sm text-mute">Add at least one page.</p>}
      </div>
    </div>
  );
}

/** The cover: which half of its picture is the front, and the spine between the halves (the printer gives it). */
function CoverFields({ front, spineMm, saving, onSave }: { front: "left" | "right"; spineMm: number; saving: boolean; onSave: (p: { coverFront?: "left" | "right"; spineMm?: number }) => void }) {
  const [spine, setSpine] = useState(String(spineMm));
  useEffect(() => setSpine(String(spineMm)), [spineMm]);
  const commit = () => { const n = Number(spine); if (spine.trim() && Number.isFinite(n) && n >= 0 && n <= 200) { if (n !== spineMm) onSave({ spineMm: n }); } else setSpine(String(spineMm)); };
  return (
    <section aria-labelledby="cover-settings" className="grid gap-2">
      <h2 id="cover-settings" className="text-sm font-medium">The cover <span className="font-normal text-mute">· the back and front covers in one picture, outside the page numbers</span></h2>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="grid gap-1.5 text-sm font-medium">
          <span>The front cover is the</span>
          <Segmented id="cover-front" label="Which half of the cover picture is the front" value={front} onChange={(v) => onSave({ coverFront: v })}
            options={[{ value: "left", label: "Left half" }, { value: "right", label: "Right half" }]} />
        </div>
        <Field label="Spine (mm)" hint="From the printer; 0 when the cover picture has no spine">
          <input inputMode="decimal" value={spine} onChange={(e) => setSpine(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
            aria-busy={saving || undefined} className={cn(fieldCls, "w-28 font-mono font-normal")} />
        </Field>
      </div>
    </section>
  );
}

/** One book page's size: a size from Settings, or a custom one. */
function PageSizeField({ size, presets, saving, onSave }: { size: PageSize | null; presets: string[]; saving: boolean; onSave: (s: PageSize) => void }) {
  const list = presets.map(parsePageSize).filter((x): x is PageSize => !!x);
  const current = size ? pageSizeKey(size) : "";
  const known = list.some((s) => pageSizeKey(s) === current);
  const [custom, setCustom] = useState(!!size && !known);
  const [w, setW] = useState(size && !known ? String(size.widthMm) : "");
  const [h, setH] = useState(size && !known ? String(size.heightMm) : "");
  const value = custom ? "custom" : current;
  return (
    <section aria-labelledby="page-size" className="grid gap-2">
      <h2 id="page-size" className="text-sm font-medium">Book page size <span className="font-normal text-mute">· one page; a spread is two side by side</span></h2>
      <Segmented id="page-size-pick" label="Book page size" value={value}
        onChange={(v) => { if (v === "custom") { setCustom(true); return; } setCustom(false); const s = parsePageSize(v); if (s) onSave(s); }}
        options={[...list.map((s) => ({ value: pageSizeKey(s), label: pageSizeText(s) })), { value: "custom", label: "Custom" }]} />
      {custom && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const s = { widthMm: Number(w), heightMm: Number(h) }; if (s.widthMm > 0 && s.heightMm > 0) onSave(s); }}>
          <Field label="Width (mm)"><input inputMode="decimal" value={w} onChange={(e) => setW(e.target.value)} className={cn(fieldCls, "w-28 font-mono")} /></Field>
          <Field label="Height (mm)"><input inputMode="decimal" value={h} onChange={(e) => setH(e.target.value)} className={cn(fieldCls, "w-28 font-mono")} /></Field>
          <Button type="submit" variant="secondary" loading={saving} disabled={!(Number(w) > 0 && Number(h) > 0)}>Use this size</Button>
        </form>
      )}
      {!size && <p className="text-sm text-mute">Choose the page size, so pictures twice as wide are split at the fold.</p>}
    </section>
  );
}

/** The book as it will print: facing pages side by side, spreads across both with the fold drawn. */
function BookStrip({ pictures, rtl, aspect, broken, spreads, onOpen, front, size }: { pictures: Pic[]; rtl: boolean; aspect: number; broken: Set<string>; spreads: number; onOpen: () => void; front: "left" | "right"; size: PageSize | null }) {
  const byId = new Map(pictures.map((p) => [p.id, p]));
  const book = bookPages(pictures, rtl);
  const cover = pictures.find((p) => p.layout === "cover");
  // The front cover alone, as the book shows it closed.
  const r = cover ? regionOf(cover, size, front) : null;
  const openings: (typeof book)[] = [];
  for (let i = 0; i < book.length; i += 2) openings.push(book.slice(i, i + 2));
  return (
    <section aria-labelledby="book-strip" className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="book-strip" className="text-sm font-medium">The book <span className="font-normal text-mute">· {cover ? "the cover, " : ""}{book.length} {book.length === 1 ? "page" : "pages"}{spreads ? `, ${spreads} ${spreads === 1 ? "spread" : "spreads"}` : ""}</span></h2>
        <Button size="sm" variant="ghost" icon={BookOpen} onClick={onOpen}>Open the book</Button>
      </div>
      <ol className="flex gap-3 overflow-x-auto pb-2" aria-label="Facing pages, in reading order">
        {cover && r && (
          <li className="shrink-0">
            <button type="button" onClick={onOpen} aria-label="Open the book at the front cover" className="grid gap-1 rounded-lg p-1 text-left hover:bg-soft">
              <span className="relative block h-20 overflow-hidden bg-stage shadow-sm" style={{ aspectRatio: String(aspect) }}>
                <img src={previewUrl(cover.url, 320)} alt="" draggable={false} className="absolute top-0 h-full max-w-none object-cover"
                  style={{ width: `${100 / (r.x1 - r.x0)}%`, left: `${(-100 * r.x0) / (r.x1 - r.x0)}%` }} />
              </span>
              <span className="text-center text-xs text-mute">Cover</span>
            </button>
          </li>
        )}
        {openings.map((o) => {
          const bad = o.some((b) => b.pageId && broken.has(b.pageId));
          return (
            <li key={o[0]!.number} className="shrink-0">
              <button type="button" onClick={onOpen} aria-label={`Open the book at ${o.length > 1 ? `pages ${o[0]!.number}–${o[1]!.number}` : `page ${o[0]!.number}`}`}
                className={cn("grid gap-1 rounded-lg p-1 text-left hover:bg-soft", bad && "ring-2 ring-bad")}>
                <span className={cn("flex h-20 shadow-sm", rtl && "flex-row-reverse")}>
                  {[0, 1].map((k) => {
                    const b = o[k];
                    const pic = b?.pageId ? byId.get(b.pageId) : undefined;
                    return (
                      <span key={k} className={cn("relative h-full overflow-hidden bg-stage", k === 0 ? (rtl ? "border-l" : "border-r") : "", "border-ink/20")} style={{ aspectRatio: String(aspect) }}>
                        {pic && <img src={previewUrl(pic.url, b!.half ? 320 : 160)} alt="" draggable={false}
                          className={cn("absolute top-0 h-full max-w-none", b!.half ? "w-[200%] object-cover" : "w-full object-cover", b!.half === "right" ? "-left-full" : "left-0")} />}
                      </span>
                    );
                  })}
                </span>
                <span className="text-center font-mono text-xs text-mute">{o.map((b) => b.number).join("–")}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
