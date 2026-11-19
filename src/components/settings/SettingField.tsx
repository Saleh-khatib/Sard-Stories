"use client";

import { Plus, RotateCcw, Trash2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { FIELD_META, labelOf, promptVariables } from "@/settings/meta";
import { FORCE_SIZES, OUTPUT_SIZES, PERSON_GENERATION } from "@/settings/constants";
import type { Price, TextStyle } from "@/settings/schema";
import { TextStylesEditor } from "./TextStylesEditor";
import { IconButton, Kbd, StatusPill, cn, fieldCls } from "../ui";

const CHOICES: Record<string, readonly string[]> = {
  "generation.forceSize": FORCE_SIZES,
  "generation.sheetSize": OUTPUT_SIZES,
  "generation.personGeneration": PERSON_GENERATION,
  "enhance.size": OUTPUT_SIZES,
};
const MODEL_PATHS = new Set(["models.sceneEdit", "models.characterSheet", "models.visionJudge", "models.featureCard", "models.maskSuggest", "enhance.model"]);
const MODEL_LISTS = new Set(["models.compare", "models.ocr"]);

const idOf = (path: string) => `set-${path.replace(/\./g, "-")}`;
const show = (v: unknown) => (v === null || v === "" ? "empty" : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? "the default table" : String(v));

type Props = {
  path: string;
  value: unknown;
  def: unknown;
  changedFromDefault: boolean;
  unsaved: boolean;
  error?: string;
  /** Shown when the field is empty, for values that fall back to the server's environment. */
  fallback?: string;
  models: string[];
  onChange: (v: unknown) => void;
};

/** One setting: its label, hint and unit, the control, and whether it differs from the default or is unsaved. */
export function SettingField(p: Props) {
  const meta = FIELD_META[p.path];
  const label = labelOf(p.path);
  const id = idOf(p.path);
  const wide = p.path.startsWith("prompts.") || p.path === "models.prices" || p.path === "text.styles";
  return (
    <div className={cn("grid gap-2 py-4", !wide && "md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] md:gap-6")}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={id} className="font-medium">{label}</label>
          {p.unsaved && <StatusPill status="warn">Unsaved</StatusPill>}
        </div>
        {meta?.hint && <p className="mt-0.5 text-sm text-mute">{meta.hint}</p>}
        {p.changedFromDefault && !wide && <p className="mt-0.5 text-xs text-mute">Default: <span className="font-mono">{show(p.def)}</span></p>}
      </div>
      <div className="min-w-0">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">{control(p, id)}</div>
          {p.changedFromDefault && <IconButton icon={RotateCcw} label={`Use the default for ${label}`} onClick={() => p.onChange(p.def)} />}
        </div>
        {p.error && <p className="mt-1 text-sm font-medium text-bad" role="alert">{p.error}</p>}
      </div>
    </div>
  );
}

function control(p: Props, id: string): ReactNode {
  const { path, value, onChange } = p;
  const unit = FIELD_META[path]?.unit;
  const invalid = p.error ? true : undefined;

  if (path === "text.styles") return <TextStylesEditor id={id} value={value as TextStyle[]} defaults={p.def as TextStyle[]} onChange={onChange} />;
  if (path === "models.prices") return <PriceTable id={id} value={value as Record<string, Price>} onChange={onChange} />;
  if (typeof value === "boolean") {
    return (
      <button id={id} type="button" role="switch" aria-checked={value} onClick={() => onChange(!value)} className="inline-flex min-h-11 items-center gap-3 text-sm font-medium">
        <span className={cn("relative h-6 w-11 rounded-full transition-colors", value ? "bg-brand" : "bg-soft ring-1 ring-inset ring-line")}>
          <span className={cn("absolute top-0.5 size-5 rounded-full bg-surface shadow transition-transform", value ? "translate-x-5.5" : "translate-x-0.5")} />
        </span>
        {value ? "On" : "Off"}
      </button>
    );
  }
  if (typeof value === "number" || (value === null && path === "generation.seed")) {
    return (
      <span className="flex items-center gap-2">
        <input id={id} type="number" step="any" inputMode="decimal" aria-invalid={invalid} className={cn(fieldCls, "w-40 tabular-nums")} placeholder={value === null ? "random" : undefined}
          value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? (path === "generation.seed" ? null : 0) : Number(e.target.value))} />
        {unit && <span className="text-sm text-mute">{unit}</span>}
      </span>
    );
  }
  if (Array.isArray(value)) return <ListEditor id={id} value={value as string[]} suggestions={MODEL_LISTS.has(path) ? p.models : []} onChange={onChange} />;
  if (typeof value === "string") {
    const choices = CHOICES[path];
    if (choices) return <select id={id} aria-invalid={invalid} className={cn(fieldCls, "w-48")} value={value} onChange={(e) => onChange(e.target.value)}>{choices.map((c) => <option key={c}>{c}</option>)}</select>;
    if (path.startsWith("prompts.")) return <PromptField id={id} value={value} def={p.def as string} onChange={onChange} />;
    return (
      <>
        <input id={id} aria-invalid={invalid} className={cn(fieldCls, "w-full max-w-md", MODEL_PATHS.has(path) && "font-mono")} list={MODEL_PATHS.has(path) ? "settings-models" : undefined}
          value={value} placeholder={p.fallback ? `From the server: ${p.fallback}` : undefined} onChange={(e) => onChange(e.target.value)} />
        {unit && <span className="ml-2 text-sm text-mute">{unit}</span>}
      </>
    );
  }
  return null;
}

/** A list of names (model ids), added one at a time and removed with their button. */
function ListEditor({ id, value, suggestions, onChange }: { id: string; value: string[]; suggestions: string[]; onChange: (v: string[]) => void }) {
  const [next, setNext] = useState("");
  const add = () => { const v = next.trim(); if (v && !value.includes(v)) onChange([...value, v]); setNext(""); };
  return (
    <div className="grid gap-2">
      {value.length > 0 && (
        <ol className="flex flex-wrap gap-1.5">
          {value.map((v, i) => (
            <li key={v} className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas py-0.5 pl-2.5 font-mono text-sm">
              <span className="text-mute">{i + 1}.</span>{v}
              <IconButton icon={X} label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))} className="!size-9" />
            </li>
          ))}
        </ol>
      )}
      <div className="flex gap-2">
        <input id={id} className={cn(fieldCls, "w-full max-w-sm font-mono")} list={suggestions.length ? `${id}-list` : undefined} value={next} onChange={(e) => setNext(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder="Add one, then press Enter" aria-label="Add to the list" />
        <IconButton icon={Plus} label="Add" onClick={add} disabled={!next.trim()} />
        {suggestions.length > 0 && <datalist id={`${id}-list`}>{suggestions.map((m) => <option key={m} value={m} />)}</datalist>}
      </div>
    </div>
  );
}

/** A prompt: monospace text sized to its content, with the {variables} it uses and any the default had that it lost. */
function PromptField({ id, value, def, onChange }: { id: string; value: string; def: string; onChange: (v: string) => void }) {
  const vars = promptVariables(value);
  const lost = promptVariables(def).filter((v) => !vars.includes(v));
  return (
    <div className="grid gap-2">
      <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={Math.min(14, Math.max(2, Math.ceil(value.length / 110)))}
        className={cn(fieldCls, "h-auto w-full resize-y py-2.5 font-mono text-xs leading-relaxed")} />
      {(vars.length > 0 || lost.length > 0) && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-mute">
          {vars.length > 0 && <>Fills in {vars.map((v) => <Kbd key={v}>{v}</Kbd>)}</>}
          {lost.length > 0 && <span className="text-warn">Missing from the default: {lost.join(" ")}</span>}
        </p>
      )}
    </div>
  );
}

const PRICE_COLS: { key: keyof Price; label: string }[] = [
  { key: "inputPerM", label: "Input" },
  { key: "outputImagePerM", label: "Image output" },
  { key: "outputTextPerM", label: "Text output" },
];

/** Prices per model, in US dollars per million tokens. */
function PriceTable({ id, value, onChange }: { id: string; value: Record<string, Price>; onChange: (v: Record<string, Price>) => void }) {
  const [model, setModel] = useState("");
  const set = (m: string, k: keyof Price, n: number) => onChange({ ...value, [m]: { ...value[m]!, [k]: n } });
  return (
    <div className="grid gap-3">
      <div className="overflow-x-auto">
        <table id={id} className="w-full min-w-[34rem] text-sm">
          <caption className="sr-only">Prices in US dollars per million tokens</caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-mute">
              <th scope="col" className="py-2 pr-3 font-medium">Model</th>
              {PRICE_COLS.map((c) => <th key={c.key} scope="col" className="px-2 py-2 font-medium">{c.label} <span className="font-normal">$/M</span></th>)}
              <th scope="col" className="w-12"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {Object.entries(value).map(([m, price]) => (
              <tr key={m}>
                <th scope="row" className="py-1.5 pr-3 text-left font-mono font-normal">{m}</th>
                {PRICE_COLS.map((c) => (
                  <td key={c.key} className="px-2 py-1.5">
                    <input type="number" step="any" min={0} inputMode="decimal" aria-label={`${c.label} price for ${m}`} className={cn(fieldCls, "w-28 tabular-nums")} value={price[c.key]} onChange={(e) => set(m, c.key, e.target.value === "" ? 0 : Number(e.target.value))} />
                  </td>
                ))}
                <td><IconButton icon={Trash2} label={`Remove ${m}`} onClick={() => { const { [m]: _gone, ...rest } = value; void _gone; onChange(rest); }} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const m = model.trim(); if (m && !value[m]) { onChange({ ...value, [m]: { inputPerM: 0, outputImagePerM: 0, outputTextPerM: 0 } }); setModel(""); } }}>
        <input className={cn(fieldCls, "w-full max-w-sm font-mono")} value={model} onChange={(e) => setModel(e.target.value)} placeholder="Model id, for example gemini-3-pro-image" aria-label="New model to price" />
        <IconButton icon={Plus} label="Add model" type="submit" disabled={!model.trim()} />
      </form>
    </div>
  );
}
