"use client";

import { AlertTriangle, CheckCircle2, CircleDashed, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { textPlacement, type Box, type BookPage, type PageSize } from "@/stories/book";
import { renderTokens, type SlotValue } from "@/stories/tokens";
import { previewUrl } from "../scenes/data";
import { useTextMeasure, wordsOf } from "../stories/text-layer";
import { Button, Field, cn, fieldCls } from "../ui";
import type { DraftView } from "./data";

const TextCanvas = dynamic(() => import("./TextCanvas"), { ssr: false, loading: () => <div className="grid h-64 place-items-center text-sm text-mute">Loading the page…</div> });

type Page = DraftView["pages"][number];
type Block = DraftView["texts"][number];

/** Where each text of a page goes: pick a text, draw its box on the page, move or resize it, or type its place. */
export function PagePlacer({ page, blocks: saved, slots, rtl, size, safeMm, book, onBox: save }: {
  page: Page; blocks: Block[]; slots: Record<string, SlotValue>; rtl: boolean; size: PageSize | null; safeMm: number;
  /** The book pages this picture prints on. */
  book: BookPage[];
  onBox: (b: Block, box: Box | null) => void;
}) {
  const m = useTextMeasure();
  // A moved box shows where it was put at once; the saved draft replaces it when it comes back.
  const [pending, setPending] = useState<Record<string, Box | null>>({});
  useEffect(() => setPending({}), [saved]);
  const blocks = useMemo(() => saved.map((b) => (b.id in pending ? { ...b, box: pending[b.id]! } : b)), [saved, pending]);
  const onBox = (b: Block, box: Box | null) => { setPending((p) => ({ ...p, [b.id]: box })); save(b, box); };
  const [selected, setSelected] = useState<string | null>(() => (blocks.find((b) => !b.box) ?? blocks[0])?.id ?? null);
  useEffect(() => { if (selected && !blocks.some((b) => b.id === selected)) setSelected(blocks[0]?.id ?? null); }, [blocks, selected]);
  const placement = useMemo(() => new Map(blocks.map((b) => [b.id, b.box ? textPlacement(b.box, page, size, safeMm) : null])), [blocks, page, size, safeMm]);
  const safe = [...placement.values()].find((p) => p?.safe)?.safe ?? (size ? textPlacement({ x: 0, y: 0, w: 1, h: 1 }, page, size, safeMm).safe : null);
  const current = blocks.find((b) => b.id === selected) ?? null;
  const where = current ? placement.get(current.id) : null;
  const bookNo = (half: "left" | "right" | null) => book.find((p) => p.half === half)?.number ?? book[0]?.number;
  const label = (b: Block) => { const w = renderTokens(wordsOf(b, rtl).words, slots).trim(); return w ? (w.length > 28 ? `${w.slice(0, 28)}…` : w) : "Empty text"; };

  if (!blocks.length) return <p className="text-sm text-mute">Add a text to this page first, then place it here.</p>;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <div role="group" aria-label="Text to place" className="flex flex-wrap gap-2">
        {blocks.map((b) => {
          const p = placement.get(b.id);
          const bad = !!p && (p.crossesFold || !!p.outsideSafe);
          const Icon = !b.box ? CircleDashed : bad ? AlertTriangle : CheckCircle2;
          return (
            <button key={b.id} type="button" aria-pressed={b.id === selected} onClick={() => setSelected(b.id)}
              className={cn("inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border px-3 text-left text-sm md:pointer-fine:min-h-9",
                b.id === selected ? "border-ink/40 bg-soft ring-1 ring-inset ring-ink/25" : "border-line hover:bg-soft/60")}>
              <Icon className={cn("size-4 shrink-0", !b.box ? "text-mute" : bad ? "text-warn" : "text-ok")} aria-hidden />
              <span className="text-xs text-mute">{b.style}</span>
              <span className="truncate">{label(b)}</span>
              <span className="sr-only">{!b.box ? ", not placed" : bad ? ", needs moving" : ", placed"}</span>
            </button>
          );
        })}
      </div>

      {m && (
        <TextCanvas url={previewUrl(page.url, 2000)} width={page.width} height={page.height} spread={page.layout === "spread"} safe={safe}
          blocks={blocks.map((b) => { const p = placement.get(b.id); const w = wordsOf(b, rtl); return { id: b.id, words: renderTokens(w.words, slots), rtl: w.rtl, box: b.box, bad: !!p && (p.crossesFold || !!p.outsideSafe) }; })}
          selected={selected} onSelect={setSelected} onBox={(id, box) => { const b = blocks.find((x) => x.id === id); if (b) onBox(b, box); }}
          measure={m.measure} family={m.family} maxHeight={520} />
      )}

      {current && (
        <div className="grid gap-2 text-sm" aria-live="polite">
          {!current.box ? (
            <p className="text-mute">Drag on the page to draw where “{label(current)}” goes.</p>
          ) : (
            <>
              <p>
                On book page {bookNo(where?.half ?? null)}{where?.half ? `, the ${where.half} half of the spread` : ""}.
                {!size && <span className="text-mute"> Choose the book’s page size in the Pages step to check the safe margin.</span>}
              </p>
              {where?.crossesFold && <p className="flex items-center gap-1.5 text-bad"><AlertTriangle className="size-4 shrink-0" aria-hidden />It runs across the fold, so the binding cuts the words in two.</p>}
              {where?.outsideSafe && !where.crossesFold && <p className="flex items-center gap-1.5 text-warn"><AlertTriangle className="size-4 shrink-0" aria-hidden />It is closer than {safeMm} mm to the trim{page.layout === "spread" ? " or the fold" : ""}: keep it inside the dashed lines.</p>}
              <BoxFields box={current.box} page={page} onChange={(b) => onBox(current, b)} />
              <Button size="sm" variant="ghost" icon={X} className="justify-self-start" onClick={() => onBox(current, null)}>Take it off the page</Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The box as numbers, for exact placing and for the keyboard: picture pixels. */
function BoxFields({ box, page, onChange }: { box: Box; page: Page; onChange: (b: Box) => void }) {
  const [v, setV] = useState(box);
  useEffect(() => setV(box), [box]);
  const keys = [["x", "Left"], ["y", "Top"], ["w", "Width"], ["h", "Height"]] as const;
  const commit = () => { if (keys.some(([k]) => v[k] !== box[k])) onChange(v); };
  return (
    <fieldset className="flex flex-wrap items-end gap-2">
      <legend className="sr-only">Place in pixels of the {page.width} × {page.height} picture</legend>
      {keys.map(([k, l]) => (
        <Field key={k} label={`${l} (px)`} className="w-24">
          <input inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: Number(e.target.value.replace(/\D/g, "")) || 0 })} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} className={cn(fieldCls, "w-full font-mono font-normal")} />
        </Field>
      ))}
    </fieldset>
  );
}
