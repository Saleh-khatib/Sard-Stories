"use client";

import { Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { longestNameFor, previewGender, type Personalise, type TextCharacter } from "@/stories/characters";
import type { Gender, SlotValue } from "@/stories/tokens";
import { Button, Card, Check, Field, IconButton, Segmented, cn, fieldCls } from "../ui";
import type { CharacterPatch } from "./data";

export type Preview = Record<string, { name: string; gender: Gender; drawn?: Gender | null }>;

const both = (g: Gender[]) => (g.length === 2 ? "both" : g[0]!);
const genderLabel = { boy: "Boy", girl: "Girl" } as const;

/** The preview's starting point: each character's own name, drawn gender. Kept for characters already previewed. */
export function usePreview(characters: TextCharacter[]) {
  const [preview, setPreview] = useState<Preview>({});
  const [longest, setLongest] = useState(false);
  useEffect(() => {
    setPreview((p) => Object.fromEntries(characters.map((c) => {
      const was = p[c.id];
      // A new drawn gender, or one orders may no longer pick, starts the preview again from the drawing.
      const keep = was && was.drawn === c.gender && c.allowedGenders.includes(was.gender);
      return [c.id, { name: was?.name ?? "", gender: keep ? was.gender : previewGender(c), drawn: c.gender }];
    })));
  }, [characters]);
  return { preview, setPreview, longest, setLongest };
}

/** The tokens' values for the preview: the typed name (or the character's own), or the longest-name test. */
export function slotsOf(characters: TextCharacter[], preview: Preview, longest: string | null): Record<string, SlotValue> {
  return Object.fromEntries(characters.map((c) => {
    const p = preview[c.id];
    const name = longest ? longestNameFor(longest, c) : p?.name.trim() || c.name;
    return [c.tag, { name, gender: p?.gender ?? previewGender(c) }];
  }));
}

/**
 * The story's characters as the text's variables: the tag each token uses, the gender as drawn (how the text reads
 * when an order leaves the character as it is), the genders an order may pick, a name limit, and whether orders
 * must personalise it. Every change saves at once; a new tag moves every token with it.
 */
export function CharactersCard({ characters, onPatch, error }: { characters: TextCharacter[]; onPatch: (castId: string, body: CharacterPatch) => void; error: string | null }) {
  return (
    <Card className="grid gap-1 !p-0">
      <div className="px-5 pt-4">
        <h2 className="text-lg">Characters in the text</h2>
        <p className="text-sm text-mute">Each token reads from its character. Change a tag and every token in the text moves with it.</p>
      </div>
      {!characters.length && <p className="px-5 pb-4 text-sm text-mute">No characters yet. Add them in the Characters step first.</p>}
      <ul className="divide-y divide-line">
        {characters.map((c) => <CharacterRow key={c.id} c={c} onPatch={(b) => onPatch(c.id, b)} />)}
      </ul>
      {error && <p role="alert" className="px-5 pb-4 text-sm font-medium text-bad">{error}</p>}
    </Card>
  );
}

function CharacterRow({ c, onPatch }: { c: TextCharacter; onPatch: (b: CharacterPatch) => void }) {
  const [editing, setEditing] = useState(false);
  const [tag, setTag] = useState(c.tag);
  const [limit, setLimit] = useState(c.nameMaxLength?.toString() ?? "");
  useEffect(() => { setTag(c.tag); setLimit(c.nameMaxLength?.toString() ?? ""); }, [c.tag, c.nameMaxLength]);
  const saveTag = () => { const t = tag.trim().replace(/[{}\s]/g, "").toLowerCase(); setEditing(false); if (t && t !== c.tag) onPatch({ tag: t }); else setTag(c.tag); };
  const saveLimit = () => {
    const n = limit.trim() ? Number(limit) : null;
    if (n !== null && (!Number.isInteger(n) || n < 1)) { setLimit(c.nameMaxLength?.toString() ?? ""); return; }
    if (n !== c.nameMaxLength) onPatch({ nameMaxLength: n });
  };
  return (
    <li className="grid gap-3 px-5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{c.name}</span>
        <span className="text-xs text-mute">{c.role === "main" ? "Main character" : "Secondary"}</span>
        {editing ? (
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); saveTag(); }}>
            <Field label="Tag"><input autoFocus onFocus={(e) => e.currentTarget.select()} value={tag} onChange={(e) => setTag(e.target.value)} onBlur={saveTag} onKeyDown={(e) => { if (e.key === "Escape") { setTag(c.tag); setEditing(false); } }} className={cn(fieldCls, "w-36 font-mono font-normal")} /></Field>
            <Button type="submit" size="sm" variant="secondary">Save</Button>
          </form>
        ) : (
          <span className="inline-flex items-center gap-1">
            <code className="rounded-md bg-soft px-1.5 py-0.5 font-mono text-xs">{`{${c.tag}}`}</code>
            <IconButton icon={Pencil} label={`Change the tag of ${c.name}`} onClick={() => setEditing(true)} />
          </span>
        )}
      </div>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-[auto_auto_minmax(0,1fr)_7rem]">
        <div className="grid gap-1.5 text-sm font-medium">
          <span>Drawn as</span>
          <Segmented id={`drawn-${c.id}`} label={`${c.name} is drawn as`} value={(c.gender ?? "") as Gender} onChange={(g) => onPatch({ gender: g })}
            options={[{ value: "boy", label: "Boy" }, { value: "girl", label: "Girl" }]} />
          {!c.gender && <span className="text-xs font-normal text-warn">Not set yet</span>}
        </div>
        <div className="grid gap-1.5 text-sm font-medium">
          <span>Orders may pick</span>
          <Segmented id={`allowed-${c.id}`} label={`Genders an order may pick for ${c.name}`} value={both(c.allowedGenders) as "both" | Gender}
            onChange={(v) => onPatch({ allowedGenders: v === "both" ? ["boy", "girl"] : [v] })}
            options={[{ value: "boy", label: "Boy" }, { value: "girl", label: "Girl" }, { value: "both", label: "Both" }]} />
        </div>
        {c.role === "main" ? (
          <div className="grid gap-1.5 text-sm font-medium"><span>Personalise</span><span className="flex min-h-11 items-center font-normal text-mute md:pointer-fine:min-h-10">Always: every order is for this child</span></div>
        ) : (
          <Field label="Personalise">
            <select className={cn(fieldCls, "font-normal")} value={c.personalise} onChange={(e) => onPatch({ personalise: e.target.value as Personalise })}>
              <option value="required">Required: every order names them</option>
              <option value="optional">Optional: kept as drawn if left empty</option>
              <option value="never">Never: always as drawn</option>
            </select>
          </Field>
        )}
        <Field label="Name limit" hint="Letters, if the name is in the art">
          <input inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))} onBlur={saveLimit} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} placeholder="None" className={cn(fieldCls, "font-mono font-normal")} />
        </Field>
      </div>
    </li>
  );
}

/** Who the preview reads as: a name and a gender for each character (only the genders orders may pick), or the longest name. */
export function PreviewBar({ characters, preview, setPreview, longest, setLongest, longestName, action }: { characters: TextCharacter[]; preview: Preview; setPreview: (f: (p: Preview) => Preview) => void; longest: boolean; setLongest: (v: boolean) => void; longestName: string; action?: React.ReactNode }) {
  if (!characters.length) return null;
  return (
    <section aria-label="Preview the text as" className="z-10 -mx-4 border-b border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:sticky sm:top-0">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        {characters.map((c) => {
          const p = preview[c.id] ?? { name: "", gender: previewGender(c) };
          const set = (patch: Partial<Preview[string]>) => setPreview((x) => ({ ...x, [c.id]: { ...p, ...patch } }));
          return (
            <div key={c.id} className="flex items-end gap-2">
              <Field label={`Preview ${c.name} as`}>
                <input value={longest ? longestNameFor(longestName, c) : p.name} disabled={longest} onChange={(e) => set({ name: e.target.value })} placeholder={c.name} className={cn(fieldCls, "w-36 font-normal")} />
              </Field>
              {c.allowedGenders.length > 1
                ? <Segmented id={`pv-${c.id}`} label={`Preview ${c.name} as a boy or a girl`} value={p.gender} onChange={(g) => set({ gender: g })} options={[{ value: "boy", label: genderLabel.boy }, { value: "girl", label: genderLabel.girl }]} />
                : <span className="flex min-h-11 items-center text-sm text-mute md:pointer-fine:min-h-10">{genderLabel[c.allowedGenders[0]!]} only</span>}
            </div>
          );
        })}
        <Check label={`Longest name (${longestName.length} letters)`} checked={longest} onChange={() => setLongest(!longest)} />
        {action}
      </div>
    </section>
  );
}
