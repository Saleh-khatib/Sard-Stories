"use client";

import { AlertTriangle, CheckCircle2, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import { notice } from "@/lib/motion";
import { applyTokens, plainOf, suggestTokens, type SuggestCharacter, type TokenSuggestion } from "@/stories/suggest-tokens";
import { Button, Check, Segmented } from "../ui";

type Text = { id: string; pageId: string; text: string; style: string; plainNames: string[] };
type Edit = { id: string; from: string; text: string; plainNames: string[] };
type Choice = { on: boolean; pick: number };

const flat = (s: string) => s.replace(/\s*\n\s*/g, " / ");

/**
 * Every place in the story where a name, a pronoun or a boy/girl word could become a variable, found by rules and
 * read by a person before anything changes: sure ones start ticked, the rest unticked with the reason. Applying turns
 * the ticked ones into tokens and remembers the unticked ones as written, so they are not suggested again.
 */
export function TokenReview({ texts, cast, where, saving, onApply }: {
  texts: Text[]; cast: SuggestCharacter[]; where: (pageId: string) => string; saving: boolean;
  onApply: (edits: Edit[], done: () => void) => void;
}) {
  const all = useMemo(() => suggestTokens(texts, cast), [texts, cast]);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Record<string, Choice>>({});
  const [saved, setSaved] = useState<number | null>(null);
  const of = (s: TokenSuggestion): Choice => choice[s.id] ?? { on: s.sure, pick: 0 };
  const set = (s: TokenSuggestion, c: Partial<Choice>) => setChoice((m) => ({ ...m, [s.id]: { ...of(s), ...c } }));

  const count = (k: TokenSuggestion["kind"]) => all.filter((s) => s.kind === k).length;
  const unsure = all.filter((s) => !s.sure).length;
  const ticked = all.filter((s) => of(s).on).length;
  const byText = useMemo(() => {
    const m = new Map<string, TokenSuggestion[]>();
    for (const s of all) m.set(s.textId, [...(m.get(s.textId) ?? []), s]);
    return m;
  }, [all]);

  if (!all.length && saved === null) return null;

  const apply = () => {
    const edits: Edit[] = [];
    for (const [id, list] of byText) {
      const t = texts.find((x) => x.id === id)!;
      const on = list.filter((s) => of(s).on), off = list.filter((s) => !of(s).on);
      edits.push({ id, from: t.text, text: applyTokens(t.text, on.map((s) => ({ start: s.start, end: s.end, token: s.options[of(s).pick]!.token }))), plainNames: [...t.plainNames, ...off.map(plainOf)] });
    }
    onApply(edits, () => { setSaved(ticked); setChoice({}); setOpen(false); });
  };

  return (
    <section aria-labelledby="token-review" className="grid gap-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start gap-3">
        <Sparkles className="mt-0.5 size-5 shrink-0 text-mute" aria-hidden />
        <div className="min-w-0 flex-1 basis-64">
          <h2 id="token-review" className="text-sm font-medium">Turn names and he/she words into variables</h2>
          {all.length > 0 ? (
            <p className="text-sm text-mute">
              Found <span className="font-mono">{all.length}</span>: {count("name")} names, {count("pronoun")} pronouns{count("word") ? `, ${count("word")} boy/girl words` : ""}.
              {unsure > 0 && <> <span className="font-mono">{unsure}</span> to check: they start unticked.</>} Read each one; nothing changes until you apply.
            </p>
          ) : <p className="text-sm text-mute">Nothing left to turn into a variable.</p>}
        </div>
        {all.length > 0 && !open && <Button variant="secondary" onClick={() => { setOpen(true); setSaved(null); }}>Review {all.length} {all.length === 1 ? "change" : "changes"}</Button>}
      </div>

      <AnimatePresence initial={false}>
        {saved !== null && !open && (
          <motion.p key="saved" variants={notice} initial="hidden" animate="show" exit="exit" role="status" className="flex items-center gap-1.5 text-sm text-ok">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden />{saved} {saved === 1 ? "word is" : "words are"} now variables. The rest stay as written.
          </motion.p>
        )}
      </AnimatePresence>

      {open && (
        <div className="grid gap-3 border-t border-line pt-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" onClick={() => setChoice(Object.fromEntries(all.map((s) => [s.id, { ...of(s), on: true }])))}>Tick all</Button>
            <Button size="sm" variant="ghost" onClick={() => setChoice(Object.fromEntries(all.map((s) => [s.id, { ...of(s), on: false }])))}>Untick all</Button>
          </div>
          <ul className="grid divide-y divide-line">
            {all.map((s) => {
              const t = texts.find((x) => x.id === s.textId)!;
              const c = of(s);
              const before = flat(t.text.slice(Math.max(0, s.start - 40), s.start)), after = flat(t.text.slice(s.end, s.end + 40));
              return (
                <li key={s.id} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div className="grid min-w-0 gap-1">
                    <p className="text-xs text-mute">{where(t.pageId)} · {s.name}</p>
                    <p className="text-sm">
                      <span className="text-mute">{s.start > 40 ? "…" : ""}{before}</span>
                      <mark className="rounded bg-warn/25 px-0.5 font-medium text-ink">{s.word}</mark>
                      <span className="text-mute">{after}{s.end + 40 < t.text.length ? "…" : ""}</span>
                    </p>
                    {s.why && <p className="flex items-center gap-1 text-xs text-warn"><AlertTriangle className="size-3.5 shrink-0" aria-hidden />{s.why}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {s.options.length > 1 && (
                      <Segmented id={`tok-${s.id}`} label={`How “${s.word}” reads`} value={String(c.pick)} onChange={(v) => set(s, { pick: Number(v), on: true })}
                        options={s.options.map((o, i) => ({ value: String(i), label: o.reads }))} />
                    )}
                    <Check label={`→ ${s.options[c.pick]!.reads}`} checked={c.on} onChange={() => set(s, { on: !c.on })} />
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button loading={saving} onClick={apply}>Apply {ticked} {ticked === 1 ? "change" : "changes"}</Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>Close</Button>
          </div>
        </div>
      )}
    </section>
  );
}
