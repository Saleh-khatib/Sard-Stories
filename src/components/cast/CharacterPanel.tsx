"use client";

import { Pencil, Plus, Trash2, Users } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { SPRING, listItem } from "@/lib/motion";
import { Button, Card, Field, IconButton, Inspector, Kbd, cn, fieldCls } from "../ui";
import type { Cast } from "./data";
import type { Person, Target } from "./model";

type Edits = {
  add: (body: { name: string; parentId?: string; ageYears?: number }) => Promise<Cast>;
  patch: (id: string, body: Partial<Pick<Cast, "name" | "tag" | "notes" | "ageYears">>) => void;
  remove: (id: string) => void;
};
type Counts = (id: string) => { tagged: number; suggested: number };

/** A labelled field that saves when it loses focus (or on Enter for one line). */
function SaveField({ label, value, onSave, multiline, number, hint, mono, placeholder }: { label: string; value: string; onSave: (v: string) => void; multiline?: boolean; number?: boolean; hint?: string; mono?: boolean; placeholder?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { if (v.trim() !== value.trim()) onSave(v.trim()); };
  return (
    <Field label={label} hint={hint}>
      {multiline
        ? <textarea value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} rows={3} placeholder={placeholder} className={cn(fieldCls, "h-auto min-h-20 resize-y py-2 font-normal")} />
        : <input value={v} type={number ? "number" : "text"} min={number ? 0 : undefined} max={number ? 120 : undefined} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} placeholder={placeholder} className={cn(fieldCls, "font-normal", mono && "font-mono")} />}
    </Field>
  );
}

/** A destructive button that asks for a second click instead of a browser dialog. */
function ConfirmButton({ label, confirm, onConfirm }: { label: string; confirm: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <Button variant="danger" size="sm" icon={Trash2} className="w-full" onClick={() => {
      if (armed) { setArmed(false); onConfirm(); return; }
      setArmed(true);
      timer.current = setTimeout(() => setArmed(false), 4000);
    }}>
      <span aria-live="polite">{armed ? confirm : label}</span>
    </Button>
  );
}

function TargetRow({ t, active, counts, onPick, onEdit, nested }: { t: Target; active: boolean; counts: { tagged: number; suggested: number }; onPick: () => void; onEdit?: () => void; nested?: boolean }) {
  return (
    <div className={cn("relative flex items-center gap-1 rounded-xl", nested && "ml-5", active ? "bg-soft" : "hover:bg-soft/60")}>
      {active && <motion.span layoutId="cast-target" className="absolute bottom-2 left-0 top-2 w-1 rounded-full bg-brand" transition={SPRING.snappy} aria-hidden />}
      <button type="button" onClick={onPick} aria-pressed={active} className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 text-left">
        <span className="size-3 shrink-0 rounded-full" style={{ background: t.colour }} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{t.label}</span>
          <span className="block text-xs tabular-nums text-mute">{counts.tagged} tagged{counts.suggested ? ` · ${counts.suggested} suggested` : ""}{t.cast.ageStage ? ` · ${t.cast.ageStage}` : ""}</span>
        </span>
        {t.key && <Kbd>{t.key}</Kbd>}
      </button>
      {onEdit && <IconButton icon={Pencil} label={`Edit ${t.label}`} onClick={onEdit} />}
    </div>
  );
}

export function CharacterList({ list, targets, active, onPick, onEdit, counts, onAdd, busy }: { list: Person[]; targets: Target[]; active: string | null; onPick: (id: string) => void; onEdit: (personId: string) => void; counts: Counts; onAdd: (name: string) => void; busy: boolean }) {
  const [name, setName] = useState("");
  const byId = new Map(targets.map((t) => [t.cast.id, t]));
  return (
    <Card className="!p-3">
      <div className="mb-2 flex items-baseline justify-between px-2 pt-1">
        <h2 className="text-lg">Characters</h2>
        <span className="text-xs text-mute">Pick one, then tag heads</span>
      </div>
      {!list.length && <p className="flex items-center gap-2 px-2 py-3 text-sm text-mute"><Users className="size-4" aria-hidden />No characters yet. Add the hero first.</p>}
      <ul className="grid gap-0.5">
        <AnimatePresence initial={false}>
          {list.map((p) => (
            <motion.li key={p.person.id} layout="position" variants={listItem} initial="hidden" animate="show" exit="exit" className="grid gap-0.5">
              {p.ages.length ? (
                <>
                  <div className="flex items-center gap-1 pl-3">
                    <span className="size-3 shrink-0 rounded-full" style={{ background: p.colour }} aria-hidden />
                    <span className="min-w-0 flex-1 truncate px-2 text-sm font-semibold">{p.person.name} <span className="font-normal text-mute">· {p.ages.length} ages</span></span>
                    <IconButton icon={Pencil} label={`Edit ${p.person.name}`} onClick={() => onEdit(p.person.id)} />
                  </div>
                  {p.ages.map((a) => <TargetRow key={a.id} t={byId.get(a.id)!} nested active={active === a.id} counts={counts(a.id)} onPick={() => onPick(a.id)} />)}
                </>
              ) : (
                <TargetRow t={byId.get(p.person.id)!} active={active === p.person.id} counts={counts(p.person.id)} onPick={() => onPick(p.person.id)} onEdit={() => onEdit(p.person.id)} />
              )}
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <form className="mt-3 flex items-end gap-2 border-t border-line px-2 pt-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onAdd(name.trim()); setName(""); } }}>
        <Field label="New character" className="min-w-0 flex-1"><input className={cn(fieldCls, "min-w-0 font-normal")} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example Saleh" /></Field>
        <Button type="submit" variant="secondary" icon={Plus} loading={busy} disabled={!name.trim()}>Add</Button>
      </form>
    </Card>
  );
}

export function CharacterInspector({ person, counts, edits, onClose }: { person: Person; counts: Counts; edits: Edits; onClose: () => void }) {
  const p = person.person;
  const [years, setYears] = useState("");
  const [armedAge, setArmedAge] = useState<string | null>(null);
  const tagged = [p, ...person.ages].reduce((a, c) => a + counts(c.id).tagged, 0);
  const toYears = (v: string) => (v === "" ? null : Number(v));
  return (
    <Inspector title={`Edit ${p.name}`} onClose={onClose}>
      <div className="grid gap-4">
        <SaveField label="Name" value={p.name} onSave={(v) => v && edits.patch(p.id, { name: v })} />
        <SaveField label="Tag" mono value={p.tag} hint={`Orders and story text use {${p.tag}}.`} onSave={(v) => v && edits.patch(p.id, { tag: v })} />
        <SaveField label="Notes for image generation" multiline value={p.notes ?? ""} placeholder="Hair, outfit, what changes between pages…" onSave={(v) => edits.patch(p.id, { notes: v || null })} />

        <section aria-label="Ages" className="grid gap-3 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">Ages</h3>
          {!person.ages.length && <p className="text-sm text-mute">One look throughout. Add an age when the character grows up in the story.</p>}
          <ul className="grid divide-y divide-line">
            {person.ages.map((a) => (
              <li key={a.id} className="grid gap-3 py-3 first:pt-0">
                <div className="grid grid-cols-[minmax(0,1fr)_6rem_auto] items-end gap-2">
                  <SaveField label="Name" value={a.name} onSave={(v) => v && edits.patch(a.id, { name: v })} />
                  <SaveField label="Years" number value={a.ageYears?.toString() ?? ""} onSave={(v) => edits.patch(a.id, { ageYears: toYears(v) })} />
                  <IconButton icon={Trash2} label={`Remove ${a.name}`} onClick={() => (counts(a.id).tagged ? setArmedAge(a.id) : edits.remove(a.id))} className="hover:!text-bad" />
                </div>
                {armedAge === a.id && (
                  <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1">Remove {a.name}? {counts(a.id).tagged} heads go back to untagged.</span>
                    <Button size="sm" variant="danger" onClick={() => { setArmedAge(null); edits.remove(a.id); }}>Remove</Button>
                    <Button size="sm" variant="ghost" onClick={() => setArmedAge(null)}>Keep</Button>
                  </div>
                )}
                <SaveField label={`Notes for ${a.name}`} multiline value={a.notes ?? ""} onSave={(v) => edits.patch(a.id, { notes: v || null })} />
              </li>
            ))}
          </ul>
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); const y = Number(years); if (years === "" || !Number.isInteger(y) || y < 0) return; void edits.add({ name: `${p.name} at ${y}`, parentId: p.id, ageYears: y }).then(() => setYears("")); }}>
            <Field label="Add an age (years)" className="min-w-0 flex-1"><input type="number" min={0} max={120} className={cn(fieldCls, "min-w-0 font-normal")} value={years} onChange={(e) => setYears(e.target.value)} /></Field>
            <Button type="submit" variant="secondary" icon={Plus} disabled={years === ""}>Add age</Button>
          </form>
        </section>

        <div className="border-t border-line pt-4">
          <ConfirmButton label={`Remove ${p.name}`} confirm={tagged ? `Click again: ${tagged} heads go back to untagged` : "Click again to remove"} onConfirm={() => { edits.remove(p.id); onClose(); }} />
        </div>
      </div>
    </Inspector>
  );
}
