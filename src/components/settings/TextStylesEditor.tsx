"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TEXT_ALIGNS } from "@/settings/constants";
import type { TextStyle } from "@/settings/schema";
import { familyFor, loadFont } from "../stories/text-layer";
import { Button, Field, IconButton, Segmented, cn, fieldCls } from "../ui";

type FontInfo = { file: string; family: string; style: string; fileName: string };

const alignLabel = { left: "Left", center: "Centre", right: "Right" } as const;
/** On screen, a point is 4/3 of a CSS pixel. */
const PX_PER_PT = 4 / 3;

/**
 * The text styles a story's text is set in: each style's font file, size, colour, glow, alignment, line height
 * and how far it may shrink to fit its box. Fonts are uploaded here (TTF or OTF) and kept under the storage root.
 */
export function TextStylesEditor({ id, value, defaults, onChange }: { id: string; value: TextStyle[]; defaults: TextStyle[]; onChange: (v: TextStyle[]) => void }) {
  const qc = useQueryClient();
  const fonts = useQuery({ queryKey: ["fonts"], queryFn: () => fetch("/api/fonts").then((r) => r.json() as Promise<{ fonts: FontInfo[] }>).then((r) => r.fonts) });
  const [name, setName] = useState("");
  const set = (i: number, patch: Partial<TextStyle>) => onChange(value.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const taken = (n: string) => value.some((s) => s.name.toLowerCase() === n.trim().toLowerCase());
  const add = () => {
    const n = name.trim();
    if (!n || taken(n)) return;
    // A new style starts from the body style's look.
    const base = value.find((s) => s.name === "Narration") ?? defaults[1] ?? value[0]!;
    onChange([...value, { ...base, name: n }]);
    setName("");
  };
  return (
    <div id={id} className="grid gap-4">
      <ul className="divide-y divide-line border-y border-line">
        {value.map((s, i) => (
          <StyleRow key={i} s={s} fonts={fonts.data ?? []} onlyOne={value.length === 1} nameTaken={(n) => value.some((x, k) => k !== i && x.name.toLowerCase() === n.trim().toLowerCase())}
            onChange={(p) => set(i, p)} onRemove={() => onChange(value.filter((_, k) => k !== i))} onUploaded={() => void qc.invalidateQueries({ queryKey: ["fonts"] })} />
        ))}
      </ul>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <Field label="New style" hint={name.trim() && taken(name) ? "A style with this name is already there." : undefined}>
          <input value={name} onChange={(e) => setName(e.target.value)} className={cn(fieldCls, "w-52 font-normal")} />
        </Field>
        <Button type="submit" variant="secondary" icon={Plus} disabled={!name.trim() || taken(name)}>Add style</Button>
      </form>
    </div>
  );
}

function StyleRow({ s, fonts, onlyOne, nameTaken, onChange, onRemove, onUploaded }: {
  s: TextStyle; fonts: FontInfo[]; onlyOne: boolean; nameTaken: (n: string) => boolean;
  onChange: (p: Partial<TextStyle>) => void; onRemove: () => void; onUploaded: () => void;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [nm, setNm] = useState(s.name);
  const [ready, setReady] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => setNm(s.name), [s.name]);
  useEffect(() => {
    setReady(false);
    let live = true;
    if (s.font) void loadFont(s.font).then(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, [s.font]);

  const upload = async (f: File) => {
    setBusy(true); setErr(null);
    const body = new FormData();
    body.append("file", f);
    const r = await fetch("/api/fonts", { method: "POST", body });
    const j = (await r.json().catch(() => ({}))) as { font?: FontInfo; error?: string };
    setBusy(false);
    if (!r.ok || !j.font) { setErr(j.error ?? "Could not upload the font."); return; }
    onUploaded();
    onChange({ font: j.font.file });
  };
  const saveName = () => { const n = nm.trim(); if (n && n !== s.name && !nameTaken(n)) onChange({ name: n }); else setNm(s.name); };
  const font = fonts.find((f) => f.file === s.font);
  const glow = s.glowPt ? `0 0 ${(s.glowPt * PX_PER_PT).toFixed(1)}px ${s.glowColor}, 0 0 ${(s.glowPt * PX_PER_PT / 2).toFixed(1)}px ${s.glowColor}` : undefined;

  return (
    <li className="grid gap-4 py-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Name" hint={nm.trim() && nm.trim() !== s.name && nameTaken(nm) ? "Another style has this name." : undefined}>
          <input value={nm} onChange={(e) => setNm(e.target.value)} onBlur={saveName} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} className={cn(fieldCls, "w-44 font-normal")} />
        </Field>
        <Field label="Font" className="min-w-0 flex-1 basis-56">
          <select value={s.font ?? ""} onChange={(e) => onChange({ font: e.target.value || null })} className={cn(fieldCls, "w-full font-normal")}>
            <option value="">The app’s own sans (no font file)</option>
            {fonts.map((f) => <option key={f.file} value={f.file}>{f.family} {f.style} · {f.fileName}</option>)}
            {s.font && !font && <option value={s.font}>Missing file {s.font}</option>}
          </select>
        </Field>
        <input ref={file} type="file" accept=".ttf,.otf,font/ttf,font/otf" className="sr-only" tabIndex={-1} aria-hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
        <Button type="button" variant="secondary" icon={Upload} loading={busy} onClick={() => file.current?.click()}>Upload a font</Button>
        {armed ? (
          <span className="flex items-center gap-1">
            <Button type="button" variant="danger" size="sm" onClick={() => { setArmed(false); onRemove(); }}>Remove {s.name}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setArmed(false)}>Keep</Button>
          </span>
        ) : (
          <IconButton icon={Trash2} label={onlyOne ? "The last style cannot be removed" : `Remove the style ${s.name}`} disabled={onlyOne} onClick={() => setArmed(true)} />
        )}
      </div>
      {err && <p role="alert" className="text-sm font-medium text-bad">{err}</p>}
      {s.font && !font && fonts.length > 0 && <p className="text-sm text-warn">This style’s font file is missing from the storage folder. Upload it again or choose another.</p>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <NumberField label="Size" unit="pt" value={s.sizePt} min={4} max={300} step={0.5} onChange={(v) => onChange({ sizePt: v })} />
        <NumberField label="Smallest size" unit="%" hint="Shrinks to fit down to this" value={s.minShrinkPct} min={30} max={100} step={1} onChange={(v) => onChange({ minShrinkPct: Math.round(v) })} />
        <NumberField label="Line height" unit="×" value={s.lineHeight} min={0.8} max={3} step={0.05} onChange={(v) => onChange({ lineHeight: v })} />
        <ColorField className="col-span-2 sm:col-span-1" label="Colour" value={s.color} onChange={(v) => onChange({ color: v })} />
        <NumberField label="Glow" unit="pt" hint="0 is none" value={s.glowPt} min={0} max={24} step={0.5} onChange={(v) => onChange({ glowPt: v })} />
        <ColorField className="col-span-2 sm:col-span-1" label="Glow colour" value={s.glowColor} onChange={(v) => onChange({ glowColor: v })} />
      </div>
      <div className="grid gap-1.5 text-sm font-medium">
        <span>Alignment</span>
        <Segmented id={`align-${s.name}`} label={`Alignment of ${s.name}`} value={s.align} onChange={(v) => onChange({ align: v })} options={TEXT_ALIGNS.map((a) => ({ value: a, label: alignLabel[a] }))} />
      </div>

      {/* The sample sits on the neutral stage, like the art it is set over, at its printed size. */}
      <div className="overflow-hidden rounded-lg bg-stage px-4 py-3" aria-label={`Sample of ${s.name}`} role="img">
        <p className="overflow-hidden text-ellipsis whitespace-nowrap" style={{ fontFamily: s.font && ready ? `"${familyFor(s.font)}", sans-serif` : undefined, fontSize: Math.min(s.sizePt * PX_PER_PT, 64), lineHeight: s.lineHeight, color: s.color, textShadow: glow, textAlign: s.align }}>
          Christopherson ran all the way home
        </p>
      </div>
    </li>
  );
}

function NumberField({ label, unit, hint, value, min, max, step, onChange }: { label: string; unit: string; hint?: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => {
    const n = Number(v);
    if (!v.trim() || !Number.isFinite(n)) { setV(String(value)); return; }
    const c = Math.min(max, Math.max(min, n));
    setV(String(c));
    if (c !== value) onChange(c);
  };
  return (
    <Field label={`${label} (${unit})`} hint={hint}>
      <input type="number" inputMode="decimal" min={min} max={max} step={step} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") commit(); }} className={cn(fieldCls, "w-full font-mono font-normal")} />
    </Field>
  );
}

function ColorField({ label, value, onChange, className }: { label: string; value: string; onChange: (v: string) => void; className?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = (x: string) => { if (/^#[0-9a-fA-F]{6}$/.test(x)) { if (x !== value) onChange(x.toLowerCase()); } else setV(value); };
  return (
    <Field label={label} className={className}>
      <span className="flex items-center gap-2">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${label}, picker`} className="h-11 w-11 shrink-0 cursor-pointer rounded-xl border border-ink/30 bg-canvas p-1 md:pointer-fine:h-10 md:pointer-fine:w-10" />
        <input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => commit(v)} onKeyDown={(e) => { if (e.key === "Enter") commit(v); }} className={cn(fieldCls, "w-full min-w-0 font-mono font-normal")} />
      </span>
    </Field>
  );
}
