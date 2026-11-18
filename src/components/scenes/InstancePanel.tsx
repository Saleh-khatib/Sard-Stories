"use client";

import { AlertTriangle, CheckCircle2, Plus, Save, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { AGE_STAGES, VIEWS } from "@/db/schema";
import { SPRING, listItem, notice } from "@/lib/motion";
import { Button, Card, Field, IconButton, Kbd, Segmented, cn, fieldCls } from "../ui";
import type { InstRow, Kind, Preview } from "./data";

export type Draft = { id?: string; kind: Kind; slotKey: string; ageStage: string; view: string; originalWords: string; newWordsTemplate: string };
export const emptyDraft = (slotKey = "hero"): Draft => ({ kind: "character", slotKey, ageStage: "child", view: "front", originalWords: "", newWordsTemplate: "" });

/** Who a character instance can be: a person (any age) or one of their ages, from the story's cast. */
export type CastOption = { id: string; label: string; tag: string; stage: string | null };

const KIND_LABEL: Record<Kind, string> = { character: "Character", art_text: "Art text", fixed_person: "Fixed person" };

export function instanceLabel(i: InstRow, castLabel: (tag: string, stage: string) => string | null): string {
  if (i.kind === "art_text") return `Art text “${i.originalWords ?? ""}”`;
  if (i.kind === "fixed_person") return "Fixed person";
  return `${castLabel(i.slotKey, i.ageStage) ?? i.slotKey} · ${i.ageStage} · ${i.view}`;
}

type Props = {
  instances: InstRow[];
  selected: string | "new";
  onSelect: (i: InstRow | "new") => void;
  colourOf: (i: InstRow) => string;
  labelOf: (i: InstRow) => string;
  draft: Draft;
  setDraft: (d: Draft) => void;
  cast: CastOption[] | null;
  preview: Preview | null;
  msg: { ok: boolean; text: string } | null;
  saving: boolean;
  canSave: boolean;
  onSave: () => void;
  onDelete: () => void;
};

/** The instances on this page, and the selected one's details. Sits beside the canvas so the art stays in view. */
export function InstancePanel(p: Props) {
  const d = p.draft;
  const set = (patch: Partial<Draft>) => p.setDraft({ ...d, ...patch });
  const castValue = p.cast?.find((o) => o.tag === d.slotKey && (o.stage === null || o.stage === d.ageStage))?.id ?? "";
  const [armed, setArmed] = useState(false);
  useEffect(() => setArmed(false), [p.selected]);

  return (
    <Card className="grid gap-4 !p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg">On this page</h2>
        <IconButton icon={Plus} label="New instance" shortcut="N" onClick={() => p.onSelect("new")} />
      </div>
      {p.instances.length === 0 && <p className="text-sm text-mute">Nothing marked yet. Click a head on the page to start.</p>}
      <ul className="grid gap-0.5">
        <AnimatePresence initial={false}>
          {p.instances.map((i) => {
            const on = p.selected === i.id;
            return (
              <motion.li key={i.id} layout="position" variants={listItem} initial="hidden" animate="show" exit="exit" className={cn("relative rounded-xl", on ? "bg-soft" : "hover:bg-soft/60")}>
                {on && <motion.span layoutId="inst-active" className="absolute bottom-2 left-0 top-2 w-1 rounded-full bg-brand" transition={SPRING.snappy} aria-hidden />}
                <button type="button" onClick={() => p.onSelect(i)} aria-pressed={on} className="flex min-h-11 w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm">
                  <span className="size-3 shrink-0 rounded-full" style={{ background: p.colourOf(i) }} aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-medium">{p.labelOf(i)}</span>
                </button>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>

      <section aria-label={p.selected === "new" ? "New instance" : "Edit instance"} className="grid gap-3 border-t border-line pt-4">
        <h3 className="text-sm font-semibold">{p.selected === "new" ? "New instance" : "Edit instance"}</h3>
        <Segmented id="kind" label="Instance kind" value={d.kind} onChange={(k) => set({ kind: k })} options={(Object.keys(KIND_LABEL) as Kind[]).map((k) => ({ value: k, label: k === "fixed_person" ? "Fixed" : KIND_LABEL[k] }))} className="w-full" />
        {d.kind === "fixed_person" && <p className="text-xs text-mute">A real person who must never change (a teammate, a coach). No edit mask may touch this one.</p>}

        {d.kind !== "fixed_person" && (p.cast ? (
          <Field label="Character" hint={p.cast.length ? undefined : "Add characters in Cast first."}>
            <select className={cn(fieldCls, "w-full font-normal")} value={castValue} onChange={(e) => { const o = p.cast!.find((x) => x.id === e.target.value); if (o) set({ slotKey: o.tag, ...(o.stage ? { ageStage: o.stage } : {}) }); }}>
              {!castValue && <option value="">{d.slotKey ? `{${d.slotKey}} (not in Cast)` : "Choose…"}</option>}
              {p.cast.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </Field>
        ) : (
          <Field label="Character slot" hint="The tag used in orders, for example hero.">
            <input className={cn(fieldCls, "w-full font-mono font-normal")} value={d.slotKey} onChange={(e) => set({ slotKey: e.target.value })} />
          </Field>
        ))}

        {d.kind === "character" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Age stage"><select className={cn(fieldCls, "w-full font-normal")} value={d.ageStage} onChange={(e) => set({ ageStage: e.target.value })}>{AGE_STAGES.map((a) => <option key={a}>{a}</option>)}</select></Field>
            <Field label="View"><select className={cn(fieldCls, "w-full font-normal")} value={d.view} onChange={(e) => set({ view: e.target.value })}>{VIEWS.map((a) => <option key={a}>{a}</option>)}</select></Field>
          </div>
        )}
        {d.kind === "art_text" && (
          <>
            <Field label="Words drawn now"><input className={cn(fieldCls, "w-full font-normal")} placeholder="ALI 7" value={d.originalWords} onChange={(e) => set({ originalWords: e.target.value })} /></Field>
            <Field label="New words" hint="{HERO} is the child's name in capitals, {hero} as typed."><input className={cn(fieldCls, "w-full font-mono font-normal")} placeholder="{HERO} 7" value={d.newWordsTemplate} onChange={(e) => set({ newWordsTemplate: e.target.value })} /></Field>
          </>
        )}

        {p.preview && (
          <p className="text-sm text-mute">
            The model sees a <span className="tabular-nums text-ink">{p.preview.cropWidth}×{p.preview.cropHeight}</span> crop ({p.preview.box.ratio}) and returns {p.preview.outputSize}. Dashed box on the page.
          </p>
        )}

        <AnimatePresence>
          {p.msg && (
            <motion.p key={p.msg.text} variants={notice} initial="hidden" animate="show" exit="exit" role="status" className={cn("flex gap-2 text-sm font-medium", p.msg.ok ? "text-ok" : "text-bad")}>
              {p.msg.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />}{p.msg.text}
            </motion.p>
          )}
        </AnimatePresence>

        <Button icon={Save} loading={p.saving} disabled={!p.canSave} onClick={p.onSave} className="w-full">
          {p.selected === "new" ? "Save instance" : "Save changes"} <Kbd>⌘S</Kbd>
        </Button>
        {d.id && (
          armed ? (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1">Delete this instance and its mask?</span>
              <Button size="sm" variant="danger" onClick={() => { setArmed(false); p.onDelete(); }}>Delete</Button>
              <Button size="sm" variant="ghost" onClick={() => setArmed(false)}>Keep</Button>
            </div>
          ) : (
            <Button variant="ghost" size="sm" icon={Trash2} onClick={() => setArmed(true)} className="justify-self-start text-bad">Delete instance</Button>
          )
        )}
      </section>
    </Card>
  );
}
