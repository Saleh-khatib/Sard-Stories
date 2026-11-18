"use client";

import { AlertTriangle, ArrowRight, Plus, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { listItem } from "@/lib/motion";
import { renderTokens, tokenProblems, tokensFor, type Gender, type SlotValue } from "@/stories/tokens";
import { previewUrl } from "../scenes/data";
import { Button, Field, IconButton, Kbd, Segmented, cn, fieldCls } from "../ui";
import type { DraftView } from "./data";
import type { StepProps } from "./Wizard";

type Block = DraftView["texts"][number];

/**
 * The words on each page. Tokens fill in each child: {hero} the name, {hero.he} the pronoun, {hero:boy|girl} any
 * gendered word. The preview shows the text as it reads for a boy or a girl. Every block saves when you leave it.
 */
export function TextsStep({ draft, options, actions, advance, setError }: StepProps) {
  const [gender, setGender] = useState<Gender>("boy");
  if (!draft) return null;
  const tags = draft.characters.map((c) => c.tag);
  const slots: Record<string, SlotValue> = Object.fromEntries(draft.characters.map((c) => [c.tag, { name: c.name, gender }]));
  const styles = options?.textStyles ?? ["Narration"];
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Segmented id="text-preview" label="Preview as" value={gender} onChange={setGender} options={[{ value: "boy", label: "Preview as a boy" }, { value: "girl", label: "Preview as a girl" }]} />
      </div>
      {!tags.length && <p className="text-center text-sm text-mute">No characters yet, so there are no tokens to use. Add them in the Characters step.</p>}

      <ol className="grid divide-y divide-line rounded-2xl border border-line bg-surface">
        {draft.pages.map((p) => {
          const blocks = draft.texts.filter((t) => t.pageId === p.id);
          return (
            <li key={p.id} className="grid gap-4 p-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
              <div className="flex items-start gap-3 sm:block">
                <img src={previewUrl(p.url, 200)} alt="" className="size-20 rounded-lg bg-stage object-contain sm:size-24" />
                <p className="text-sm font-medium tabular-nums sm:mt-1">Page {p.number}</p>
              </div>
              <div className="grid gap-3">
                <AnimatePresence initial={false}>
                  {blocks.map((b) => (
                    <motion.div key={b.id} layout="position" variants={listItem} initial="hidden" animate="show" exit="exit">
                      <TextBlockEditor block={b} styles={styles} tags={tags} slots={slots}
                        onSave={(t) => actions.saveText.mutate(t, { onError: fail })}
                        onDelete={() => actions.deleteText.mutate(b.id, { onError: fail })} />
                    </motion.div>
                  ))}
                </AnimatePresence>
                <Button size="sm" variant="ghost" icon={Plus} className="justify-self-start" loading={actions.saveText.isPending && actions.saveText.variables?.pageId === p.id && !actions.saveText.variables?.id}
                  onClick={() => actions.saveText.mutate({ pageId: p.id, style: blocks.length ? "Narration" : styles.includes("Narration") ? "Narration" : styles[0]!, text: "" }, { onError: fail })}>
                  Add text to page {p.number}
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      <Button size="lg" icon={ArrowRight} onClick={() => void advance()} className="justify-self-center px-10">Continue</Button>
    </div>
  );
}

function TextBlockEditor({ block, styles, tags, slots, onSave, onDelete }: { block: Block; styles: string[]; tags: string[]; slots: Record<string, SlotValue>; onSave: (t: { id: string; pageId: string; style: string; text: string; textAr: string | null }) => void; onDelete: () => void }) {
  const [style, setStyle] = useState(block.style);
  const [text, setText] = useState(block.text);
  const [textAr, setTextAr] = useState(block.textAr ?? "");
  const [focused, setFocused] = useState(false);
  const [armed, setArmed] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setStyle(block.style); setText(block.text); setTextAr(block.textAr ?? ""); }, [block]);
  const save = (patch: Partial<{ style: string; text: string; textAr: string }> = {}) => {
    const next = { style, text, textAr, ...patch };
    if (next.style === block.style && next.text === block.text && (next.textAr || null) === (block.textAr || null)) return;
    onSave({ id: block.id, pageId: block.pageId, style: next.style, text: next.text, textAr: next.textAr || null });
  };
  const problems = useMemo(() => [...tokenProblems(text, tags), ...tokenProblems(textAr, tags)], [text, textAr, tags]);
  const insert = (token: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? text.length, end = el?.selectionEnd ?? text.length;
    const next = text.slice(0, at) + token + text.slice(end);
    setText(next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + token.length, at + token.length); });
  };

  return (
    <div className="grid gap-2 rounded-xl border border-line bg-canvas p-3" onFocus={() => setFocused(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { setFocused(false); save(); } }}>
      <div className="flex items-end gap-2">
        <Field label="Style" className="w-40">
          <select className={cn(fieldCls, "font-normal")} value={style} onChange={(e) => { setStyle(e.target.value); save({ style: e.target.value }); }}>
            {[...new Set([...styles, style])].map((s) => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <span className="flex-1" />
        {armed ? (
          <span className="flex gap-1" role="alert"><Button size="sm" variant="danger" onClick={onDelete}>Delete</Button><Button size="sm" variant="ghost" onClick={() => setArmed(false)}>Keep</Button></span>
        ) : <IconButton icon={Trash2} label="Delete this text" onClick={() => setArmed(true)} className="hover:!text-bad" />}
      </div>
      <Field label="Text">
        <textarea ref={area} value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(8, Math.max(2, Math.ceil(text.length / 80)))} placeholder="{hero} was a happy {hero:boy|girl} who loved football." className={cn(fieldCls, "h-auto resize-y py-2 font-normal")} />
      </Field>
      {focused && tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1" aria-label="Insert a token">
          <span className="mr-1 text-xs text-mute">Insert:</span>
          {tags.flatMap((t) => tokensFor(t)).map((tok) => (
            <button key={tok} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(tok)} className="inline-flex min-h-9 items-center rounded-md border border-line bg-surface px-2 font-mono text-xs hover:bg-soft pointer-coarse:min-h-11">{tok}</button>
          ))}
        </div>
      )}
      {text.trim() && <p className="text-sm"><span className="text-xs font-medium text-mute">Reads: </span>{renderTokens(text, slots)}</p>}
      <details className="text-sm" open={!!textAr}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-mute md:pointer-fine:min-h-8">{textAr ? "Arabic version" : "Add an Arabic version"}</summary>
        <Field label="Arabic text" className="mt-1">
          <textarea dir="rtl" lang="ar" value={textAr} onChange={(e) => setTextAr(e.target.value)} rows={2} className={cn(fieldCls, "h-auto w-full resize-y py-2 font-normal")} />
        </Field>
        {textAr.trim() && <p dir="rtl" lang="ar" className="mt-1">{renderTokens(textAr, slots)}</p>}
      </details>
      {problems.map((p, i) => <p key={i} className="flex items-center gap-1.5 text-sm text-bad"><AlertTriangle className="size-4 shrink-0" aria-hidden />{p.message}</p>)}
      {focused && <p className="text-xs text-mute">Saves when you leave this block. <Kbd>{"{hero}'s"}</Kbd> works for the possessive.</p>}
    </div>
  );
}
