"use client";

import { AlertTriangle, ArrowRight, BookOpen, Check, CheckCircle2, Pencil, Send } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { press } from "@/lib/motion";
import { previewUrl } from "../scenes/data";
import { PageFlipper } from "../stories/PageFlipper";
import { useCheck, usePreview } from "../stories/data";
import { Button, Field, StatusPill, cn, fieldCls } from "../ui";
import { withAnswer } from "./data";
import type { StepProps } from "./Wizard";

/** One line of text, focused, Enter to continue. */
export function NameStep({ step, answers, advance, saving }: StepProps & { saving: boolean }) {
  const [v, setV] = useState(answers.name);
  const max = step.type === "text" ? step.maxLength : 80;
  const submit = () => { if (v.trim()) void advance({ name: v.trim() }); };
  return (
    <form className="mx-auto grid max-w-xl gap-6" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <Field label="Story name">
        <input autoFocus value={v} maxLength={max} onChange={(e) => setV(e.target.value)} placeholder={step.type === "text" ? step.placeholder : undefined} className={cn(fieldCls, "h-14 text-center text-xl font-normal md:pointer-fine:h-14")} />
      </Field>
      <Button type="submit" size="lg" icon={ArrowRight} loading={saving} disabled={!v.trim()} className="justify-self-center px-10">Continue</Button>
    </form>
  );
}

const optionLabel = (field: string, v: string) => (field === "ageRange" ? `${v.replace("-", "–")} years` : v);

/**
 * Option cards. A single choice moves on by itself a moment after it is picked; a multiple choice has Continue.
 * Swatches show colours; chips are small toggles.
 */
export function ChoiceStep({ step, draft, answers, options, advance, saving }: StepProps & { saving: boolean }) {
  if (step.type !== "choice") return null;
  const field = step.field;
  const list = Array.isArray(step.options) ? step.options : ((options?.[step.options.from as keyof typeof options] ?? []) as string[]).map((v) => ({ value: v, label: optionLabel(field, v), description: undefined as string | undefined }));
  const current = answers[field as keyof typeof answers];
  return <ChoiceBody key={step.id} step={step} field={field} list={list} current={current} saving={saving}
    onSave={(value) => advance({ settings: withAnswer(draft, options, field, value) })} />;
}

function ChoiceBody({ step, list, current, saving, onSave }: { step: Extract<StepProps["step"], { type: "choice" }>; field: string; list: { value: string; label: string; description?: string }[]; current: unknown; saving: boolean; onSave: (value: unknown) => Promise<void> }) {
  const multiple = step.multiple;
  const [picked, setPicked] = useState<string[]>(Array.isArray(current) ? current.map(String) : current ? [String(current)] : []);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const choose = (v: string) => {
    if (multiple) { setPicked((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v])); return; }
    setPicked([v]);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void onSave(v), step.autoAdvanceMs ?? 0);
  };
  if (!list.length) return <p className="text-center text-mute">No choices are set up. Add them in Settings, Stories tab.</p>;
  const swatch = step.display === "swatches", chips = step.display === "chips";
  return (
    <div className="grid gap-8">
      <div role={multiple ? "group" : "radiogroup"} aria-label={step.label} className={cn("mx-auto w-full gap-3", swatch ? "grid max-w-md grid-cols-3 sm:grid-cols-5" : chips ? "flex max-w-xl flex-wrap justify-center" : "grid max-w-xl sm:grid-cols-2")}>
        {list.map((o) => {
          const on = picked.includes(o.value);
          return (
            <motion.button key={o.value} type="button" role={multiple ? "checkbox" : "radio"} aria-checked={on} onClick={() => choose(o.value)} whileTap={press.whileTap} transition={press.transition}
              className={cn("relative rounded-2xl border text-left transition-colors", on ? "border-brand bg-brand/10" : "border-line bg-surface hover:border-ink/40",
                swatch ? "grid aspect-square place-items-center p-2" : chips ? "inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-medium" : "min-h-16 px-5 py-4")}>
              {swatch ? (
                <>
                  <span className="size-12 rounded-full ring-1 ring-ink/15" style={{ background: o.value }} aria-hidden />
                  <span className="mt-1 font-mono text-xs text-mute">{o.label}</span>
                </>
              ) : (
                <>
                  <span className={cn("font-medium", !chips && "text-lg")}>{o.label}</span>
                  {o.description && <span className="block text-sm text-mute">{o.description}</span>}
                </>
              )}
              <AnimatePresence>
                {on && (
                  <motion.span initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.6, opacity: 0 }} className={cn("grid size-6 place-items-center rounded-full bg-brand text-on-brand", chips ? "" : "absolute right-3 top-3")} aria-hidden>
                    <Check className="size-4" />
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
          );
        })}
      </div>
      {multiple && <Button size="lg" icon={ArrowRight} loading={saving} onClick={() => void onSave(picked)} className="justify-self-center px-10">Continue</Button>}
      {!multiple && picked.length > 0 && saving && <p className="text-center text-sm text-mute">Saved. Moving on…</p>}
    </div>
  );
}

/** Everything about the story on one page, each part with Edit, and what still blocks publishing. */
export function ReviewStep({ step, draft, go, advance }: StepProps) {
  const check = useCheck(draft?.story.id ?? "");
  if (step.type !== "review" || !draft) return null;
  const s = draft.story.settings;
  const main = draft.characters.find((c) => c.role === "main");
  const secondary = draft.characters.filter((c) => c.role !== "main");
  const mapped = check.data?.pages.filter((p) => p.mapped).length ?? 0;
  const body: Record<string, React.ReactNode> = {
    name: <p className="text-lg font-medium">{draft.story.name}</p>,
    pages: (
      <div className="grid gap-2">
        <p>{draft.pages.length} {draft.pages.length === 1 ? "page" : "pages"}</p>
        <div className="flex gap-1.5 overflow-hidden">{draft.pages.slice(0, 8).map((p) => <img key={p.id} src={previewUrl(p.url, 120)} alt={`Page ${p.number}`} className="size-14 rounded-md bg-stage object-contain" />)}</div>
      </div>
    ),
    "art-style": (
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{s.artStyle || "No art style"}</span><span>· {s.ageMin != null ? `${s.ageMin}–${s.ageMax} years` : "no age"}</span>
        <span>· {s.language || "no language"}{s.readingDirection === "rtl" ? " (right to left)" : ""}</span>
        {s.accentColor && <span className="inline-flex items-center gap-1">· <span className="size-4 rounded-full ring-1 ring-ink/15" style={{ background: s.accentColor }} aria-hidden />{s.accentColor}</span>}
        {s.tags.length > 0 && <span>· {s.tags.join(", ")}</span>}
      </p>
    ),
    mapping: (
      <div className="grid gap-1">
        <p>{main ? <>Main character: <span className="font-medium">{main.name}</span></> : <span className="text-bad">No main character yet</span>}{secondary.length > 0 && <> · Secondary: {secondary.map((c) => c.name).join(", ")}</>}</p>
        <p className="text-mute">{check.data ? `${mapped} of ${check.data.pages.length} pages mapped` : "Checking…"}</p>
      </div>
    ),
    text: <p>{draft.texts.length ? (() => { const n = new Set(draft.texts.map((t) => t.pageId)).size; return `${draft.texts.length} text ${draft.texts.length === 1 ? "block" : "blocks"} on ${n} ${n === 1 ? "page" : "pages"}`; })() : <span className="text-mute">No text yet</span>}</p>,
  };
  const problems = check.data?.problems ?? [];
  return (
    <div className="grid gap-6">
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {step.sections.map((sec) => (
          <li key={sec.stepId} className="flex items-start gap-4 px-5 py-4">
            <div className="min-w-0 flex-1">
              <h2 className="mb-1 text-xs font-semibold uppercase tracking-wider text-mute">{sec.label}</h2>
              <div className="text-sm">{body[sec.stepId] ?? null}</div>
            </div>
            <Button size="sm" variant="ghost" icon={Pencil} onClick={() => go(sec.stepId)}>Edit</Button>
          </li>
        ))}
      </ul>
      {check.data && (problems.length > 0 || check.data.warnings.length > 0) && (
        <section aria-label="Before publishing" className="grid gap-2">
          {problems.length > 0 && <p className="flex items-center gap-2 font-medium text-bad"><AlertTriangle className="size-4" aria-hidden />{problems.length} {problems.length === 1 ? "thing blocks" : "things block"} publishing</p>}
          <ul className="grid max-h-60 gap-1 overflow-y-auto text-sm">
            {problems.slice(0, 40).map((p, i) => <li key={i} className="text-bad">{p.message}</li>)}
            {check.data.warnings.map((w) => <li key={w} className="text-mute">{w}</li>)}
          </ul>
        </section>
      )}
      {check.data?.ok && <p className="flex items-center justify-center gap-2 font-medium text-ok"><CheckCircle2 className="size-5" aria-hidden />Ready to publish</p>}
      <Button size="lg" icon={ArrowRight} onClick={() => void advance()} className="justify-self-center px-10">Read it through</Button>
    </div>
  );
}

/** The book as a reader sees it, then Publish. Publishing saves a frozen version and makes it live. */
export function PreviewStep({ draft, actions, go }: StepProps) {
  const id = draft?.story.id ?? "";
  const check = useCheck(id);
  const preview = usePreview(id, "working");
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [published, setPublished] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!draft) return null;
  const cover = draft.pages[0];
  const ok = !!check.data?.ok;
  return (
    <div className="grid gap-8">
      <button type="button" onClick={() => setOpen(true)} disabled={!cover} className="group mx-auto block w-full max-w-md overflow-hidden rounded-2xl border border-line bg-stage">
        {cover ? <img src={previewUrl(cover.url, 720)} alt="" className="aspect-[4/3] w-full object-contain transition-transform group-hover:scale-[1.02]" /> : <span className="block py-16 text-mute">No pages yet</span>}
        <span className="flex items-center justify-center gap-2 border-t border-line bg-surface py-3 font-medium"><BookOpen className="size-4" aria-hidden />Open the book</span>
      </button>

      {published ? (
        <div className="grid justify-items-center gap-3 text-center" role="status">
          <StatusPill status="ok">v{published} is live</StatusPill>
          <p className="text-mute">The version is frozen with its own copy of every page. Editing the story from now on starts v{published + 1} as a draft.</p>
          <Link href={`/stories/${id}`} className="inline-flex min-h-11 items-center rounded-xl bg-brand px-6 font-medium text-on-brand hover:bg-brand-hover">Open the story</Link>
        </div>
      ) : (
        <form className="mx-auto grid w-full max-w-md gap-4" onSubmit={(e) => {
          e.preventDefault();
          setErr(null);
          actions.publish.mutate(note, { onSuccess: (r) => setPublished(r.version), onError: (x) => setErr(x instanceof Error ? x.message : String(x)) });
        }}>
          <Field label="Note for this version (optional)"><input className={cn(fieldCls, "font-normal")} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: first release" /></Field>
          <Button type="submit" size="lg" icon={Send} loading={actions.publish.isPending} disabled={!ok}>Publish v{draft.story.draftVersion ?? (draft.story.currentVersion ?? 0) + 1}</Button>
          {!ok && check.data && <p className="text-center text-sm text-bad">{check.data.problems.length} {check.data.problems.length === 1 ? "thing blocks" : "things block"} publishing. <button type="button" className="underline" onClick={() => go("review")}>See what</button></p>}
          {err && <p role="alert" className="text-center text-sm font-medium text-bad">{err}</p>}
        </form>
      )}
      <AnimatePresence>{open && <PageFlipper preview={preview.data} loading={preview.isPending} title={draft.story.name} onClose={() => setOpen(false)} />}</AnimatePresence>
    </div>
  );
}
