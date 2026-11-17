"use client";

import { AlertTriangle, Check, CheckCircle2, EyeOff, MessageSquare, Plus, ScanFace, Sparkles, Trash2, Upload, Users, Wand2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Card, Field, PageHeader, Segmented, cn, fieldCls } from "@/components/ui";

type StoryRow = { id: string; name: string; detected: boolean; pages: number; heads: number };
type Cast = { id: string; name: string; tag: string; parentId: string | null; ageYears: number | null; ageStage: string | null; notes: string | null };
type Head = { id: string; page: number; cropUrl: string; castId: string | null; suggestedCastId: string | null; suggestedScore: number | null; ignored: boolean; note: string | null };
type Detail = { story: { id: string; name: string; detected: boolean; tuned: boolean }; pages: { id: string; number: number }[]; cast: Cast[]; heads: Head[] };
type Filter = "todo" | "suggested" | "tagged" | "ignored" | "all";

// Categorical colours for cast members (data colours, not UI chrome).
const PALETTE = ["#3b82f6", "#22c55e", "#a855f7", "#eab308", "#06b6d4", "#ec4899", "#f97316", "#14b8a6"];


async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `Request failed (${r.status})`);
  return j as T;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Click to rename; saves when the field loses focus or Enter is pressed. */
function EditableText({ value, label, onSave, className, multiline }: { value: string; label: string; onSave: (v: string) => void; className?: string; multiline?: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { if (v.trim() !== value.trim()) onSave(v); };
  return multiline
    ? <textarea aria-label={label} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} rows={2} placeholder="Notes for image generation (hair, outfit, what changed...)" className={cn("min-w-0 resize-y rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-mute focus-visible:border-accent", className)} />
    : <input aria-label={label} value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className={cn("min-w-0 rounded-lg border border-transparent bg-transparent px-1 py-0.5 font-medium text-ink hover:border-line focus-visible:border-accent", className)} />;
}

export default function CastPage() {
  const [stories, setStories] = useState<StoryRow[]>([]);
  const [storyId, setStoryId] = useState<string | null>(null);
  const [d, setD] = useState<Detail | null>(null);
  const [filter, setFilter] = useState<Filter>("todo");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [ageFor, setAgeFor] = useState<string | null>(null);
  const [ageYears, setAgeYears] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sidecar, setSidecar] = useState<boolean | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const [importName, setImportName] = useState("");

  const loadStories = useCallback(async () => {
    const r = await api<{ stories: StoryRow[] }>("/api/stories");
    setStories(r.stories);
    return r.stories;
  }, []);
  const load = useCallback(async (id: string) => {
    const r = await api<Detail>(`/api/stories/${id}`);
    setD(r);
    const leaf = (c: Cast) => !r.cast.some((k) => k.parentId === c.id);
    setActive((cur) => (cur && r.cast.some((c) => c.id === cur && leaf(c)) ? cur : r.cast.find(leaf)?.id ?? null));
  }, []);
  useEffect(() => { void loadStories().then((s) => { if (s[0]) setStoryId((c) => c ?? s[0]!.id); }); void api<{ ok: boolean }>("/api/sidecar/status").then((r) => setSidecar(r.ok)); }, [loadStories]);
  useEffect(() => { if (storyId) { setSel(new Set()); void load(storyId).catch((e) => setMsg({ ok: false, text: e.message })); } }, [storyId, load]);

  const run = async (label: string, fn: () => Promise<string | void>) => {
    setBusy(label); setMsg(null);
    try {
      const text = await fn();
      if (storyId) await load(storyId);
      await loadStories();
      if (text) setMsg({ ok: true, text });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(null); }
  };

  const persons = useMemo(() => (d?.cast ?? []).filter((c) => !c.parentId), [d]);
  const agesOf = useCallback((id: string) => (d?.cast ?? []).filter((c) => c.parentId === id), [d]);
  // A person and all their ages share one colour; heads are tagged to the age (or to the person when there are no ages).
  const colour = useMemo(() => {
    const m = new Map<string, string>();
    persons.forEach((p, i) => { m.set(p.id, PALETTE[i % PALETTE.length]!); (d?.cast ?? []).filter((c) => c.parentId === p.id).forEach((k) => m.set(k.id, PALETTE[i % PALETTE.length]!)); });
    return m;
  }, [persons, d]);
  const castName = (id: string | null) => d?.cast.find((c) => c.id === id)?.name ?? "";
  const patchCast = (id: string, body: Record<string, unknown>) => run("edit", async () => { await api(`/api/stories/${storyId}/cast/${id}`, json("PATCH", body)); });
  const counts = useMemo(() => {
    const h = d?.heads ?? [];
    return {
      todo: h.filter((x) => !x.castId && !x.ignored).length,
      suggested: h.filter((x) => !x.castId && !x.ignored && x.suggestedCastId).length,
      tagged: h.filter((x) => x.castId).length,
      ignored: h.filter((x) => x.ignored).length,
      all: h.length,
    };
  }, [d]);
  const shown = useMemo(() => (d?.heads ?? []).filter((h) => ({ todo: !h.castId && !h.ignored, suggested: !h.castId && !h.ignored && !!h.suggestedCastId, tagged: !!h.castId, ignored: h.ignored, all: true })[filter]), [d, filter]);
  const perCast = (id: string) => ({ tagged: d?.heads.filter((h) => h.castId === id).length ?? 0, suggested: d?.heads.filter((h) => !h.castId && h.suggestedCastId === id).length ?? 0 });

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const assign = (ids: string[], body: { castId?: string | null; ignored?: boolean }, label: string) =>
    run(label, async () => { await api(`/api/stories/${storyId}/heads`, json("PATCH", { headIds: ids, ...body })); setSel(new Set()); });
  const acceptSuggestions = () => run("accept", async () => {
    const byCast = new Map<string, string[]>();
    for (const h of shown) if (!h.castId && h.suggestedCastId) byCast.set(h.suggestedCastId, [...(byCast.get(h.suggestedCastId) ?? []), h.id]);
    for (const [castId, ids] of byCast) await api(`/api/stories/${storyId}/heads`, json("PATCH", { headIds: ids, castId }));
    return `Confirmed ${[...byCast.values()].reduce((a, b) => a + b.length, 0)} suggestions`;
  });

  const importStory = () => run("import", async () => {
    const list = files.current?.files;
    if (!list?.length) throw new Error("Choose the page PNG files first");
    const fd = new FormData();
    fd.set("name", importName || "New story");
    [...list].forEach((f) => fd.append("pages", f));
    const r = await api<{ story: { id: string; pages: number } }>("/api/stories", { method: "POST", body: fd });
    setStoryId(r.story.id);
    setImportName("");
    return `Imported ${r.story.pages} pages`;
  });

  return (
    <div>
      <PageHeader title="Cast" subtitle="Tag a few heads for each character. The rest are matched for you to confirm, and every correction makes the next match better." />

      <Card className="mb-5 flex flex-wrap items-end gap-3">
        <label className="grid gap-1.5 text-sm font-medium">Story
          <select className={cn(fieldCls, "min-w-56")} value={storyId ?? ""} onChange={(e) => setStoryId(e.target.value || null)}>
            {!stories.length && <option value="">No stories yet</option>}
            {stories.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.pages} pages)</option>)}
          </select>
        </label>
        <Button variant={d?.story.detected ? "secondary" : "primary"} icon={ScanFace} loading={busy === "detect"} disabled={!storyId || sidecar === false} onClick={() => run("detect", async () => { const r = await api<{ pages: number; heads: number }>(`/api/stories/${storyId}/detect`, { method: "POST" }); return `Found ${r.heads} heads on ${r.pages} pages`; })}>
          {d?.story.detected ? "Detect again" : "Detect heads"}
        </Button>
        {sidecar === false ? <Badge tone="bad" icon={AlertTriangle}>Masking service is not running</Badge> : sidecar ? <Badge tone="ok" icon={CheckCircle2}>Masking service ready</Badge> : null}
        <details className="w-full border-t border-line pt-3">
          <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium"><Upload className="size-4" aria-hidden /> Import another story</summary>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Field label="Story name"><input className={fieldCls} value={importName} onChange={(e) => setImportName(e.target.value)} placeholder="Story name" /></Field>
            <Field label="Page images (PNG, one per page)"><input ref={files} type="file" accept="image/png" multiple className="min-h-11 max-w-64 py-2 text-sm" /></Field>
            <Button variant="secondary" icon={Upload} loading={busy === "import"} onClick={importStory}>Import pages</Button>
          </div>
        </details>
      </Card>

      <AnimatePresence>
        {msg && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="status" className={cn("mb-4 flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm font-medium", msg.ok ? "border-ok/30 bg-ok/10 text-ok" : "border-bad/30 bg-bad/10 text-bad")}>
            {msg.ok ? <CheckCircle2 className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}{msg.text}
          </motion.div>
        )}
      </AnimatePresence>

      {!d ? (
        <Card className="grid place-items-center gap-2 py-16 text-center text-mute"><Users className="size-8" aria-hidden />Import a story's page images to begin.</Card>
      ) : !d.story.detected ? (
        <Card className="grid place-items-center gap-3 py-16 text-center"><ScanFace className="size-8 text-mute" aria-hidden /><p className="text-mute">Heads have not been detected yet. This runs on this computer and costs nothing.</p></Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
          <Card className="h-fit">
            <h2 className="mb-1 text-2xl">Characters</h2>
            <p className="mb-3 text-sm text-mute">Add a character, then add each age they appear at. Tag heads to an age.</p>
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">
              {persons.map((p) => {
                const ages = agesOf(p.id);
                const leafRow = (c: Cast, nested: boolean) => {
                  const n = perCast(c.id);
                  return (
                    <div key={c.id} className={cn("rounded-2xl border p-3", nested && "ml-4", active === c.id ? "border-accent bg-accent/10" : "border-line")}>
                      <div className="flex items-center gap-2">
                        <button className="flex min-h-11 flex-1 items-center gap-2 text-left" onClick={() => setActive(c.id)} aria-pressed={active === c.id} aria-label={`Tag heads as ${c.name}`}>
                          <span className="size-3.5 shrink-0 rounded-full" style={{ background: colour.get(c.id) }} aria-hidden />
                          <span className="min-w-0 text-xs text-mute">{`{${c.tag}}`} · {n.tagged} tagged{n.suggested ? ` · ${n.suggested} suggested` : ""}{c.ageStage ? ` · ${c.ageStage} sheet` : ""}</span>
                        </button>
                        {c.parentId && (
                          <label className="flex items-center gap-1 text-xs font-medium text-mute">Age
                            <input type="number" min={0} max={120} defaultValue={c.ageYears ?? ""} aria-label={`Age of ${c.name} in years`} className={cn(fieldCls, "h-9 w-16 px-2")} onBlur={(e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== c.ageYears) void patchCast(c.id, { ageYears: v }); }} />
                          </label>
                        )}
                        <button aria-label={`Remove ${c.name}`} className="grid size-11 place-items-center rounded-full text-mute hover:bg-soft hover:text-bad" onClick={() => { const t = (ages.length && !c.parentId ? ages.reduce((a, k) => a + perCast(k.id).tagged, 0) : n.tagged); if (t && !window.confirm(`Remove ${c.name}? Their ${t} tagged heads go back to untagged.`)) return; void run("rm", async () => { await api(`/api/stories/${storyId}/cast/${c.id}`, { method: "DELETE" }); }); }}><Trash2 className="size-4" aria-hidden /></button>
                      </div>
                      <EditableText value={c.name} label={`Name of ${c.name}`} onSave={(v) => void patchCast(c.id, { name: v })} className="w-full" />
                      <EditableText value={c.notes ?? ""} label={`Notes for ${c.name}`} multiline onSave={(v) => void patchCast(c.id, { notes: v })} className="mt-2 w-full" />
                    </div>
                  );
                };
                return (
                  <li key={p.id} className="grid grid-cols-[minmax(0,1fr)] gap-2">
                    {ages.length ? (
                      <>
                        <div className="flex items-center gap-2 px-1"><span className="size-3.5 rounded-full" style={{ background: colour.get(p.id) }} aria-hidden /><EditableText value={p.name} label={`Name of ${p.name}`} onSave={(v) => void patchCast(p.id, { name: v })} className="flex-1 text-base" /><span className="text-xs text-mute">{ages.length} ages</span>
                          <button aria-label={`Remove ${p.name} and all ages`} className="grid size-11 place-items-center rounded-full text-mute hover:bg-soft hover:text-bad" onClick={() => { const t = ages.reduce((a, k) => a + perCast(k.id).tagged, 0); if (!window.confirm(`Remove ${p.name} and all ${ages.length} ages? ${t} tagged heads go back to untagged.`)) return; void run("rm", async () => { await api(`/api/stories/${storyId}/cast/${p.id}`, { method: "DELETE" }); }); }}><Trash2 className="size-4" aria-hidden /></button>
                        </div>
                        <EditableText value={p.notes ?? ""} label={`Notes for ${p.name}`} multiline onSave={(v) => void patchCast(p.id, { notes: v })} className="ml-4 w-[calc(100%-1rem)]" />
                        {ages.map((k) => leafRow(k, true))}
                      </>
                    ) : leafRow(p, false)}
                    {ageFor === p.id ? (
                      <form className="ml-4 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); const y = Number(ageYears); if (!Number.isInteger(y) || y < 0) return; void run("age", async () => { const r = await api<{ cast: Cast }>(`/api/stories/${storyId}/cast`, json("POST", { name: `${p.name} at ${y}`, parentId: p.id, ageYears: y })); setActive(r.cast.id); setAgeFor(null); setAgeYears(""); }); }}>
                        <input autoFocus type="number" min={0} max={120} className={cn(fieldCls, "w-28")} value={ageYears} onChange={(e) => setAgeYears(e.target.value)} placeholder="Age (years)" aria-label={`Age of the new version of ${p.name}`} />
                        <Button type="submit" size="sm">Add age</Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setAgeFor(null)}>Cancel</Button>
                      </form>
                    ) : (
                      <Button variant="ghost" size="sm" icon={Plus} className="ml-4 justify-self-start" onClick={() => { setAgeFor(p.id); setAgeYears(""); }}>Add an age of {p.name}</Button>
                    )}
                  </li>
                );
              })}
            </ul>
            <form className="mt-4 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!newName.trim()) return; void run("add", async () => { const r = await api<{ cast: Cast }>(`/api/stories/${storyId}/cast`, json("POST", { name: newName })); setNewName(""); setActive(r.cast.id); }); }}>
              <Field label="Add a character" className="min-w-0 flex-1"><input className={cn(fieldCls, "min-w-0")} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Saleh" /></Field>
              <Button type="submit" variant="secondary" icon={Plus} aria-label="Add character" />
            </form>
          </Card>

          <div className="min-w-0">
            <Card className="mb-4 flex flex-wrap items-center gap-3">
              <Segmented id="cast-filter" value={filter} onChange={setFilter} options={[
                { value: "todo", label: `To do ${counts.todo}` }, { value: "suggested", label: `Suggested ${counts.suggested}` },
                { value: "tagged", label: `Tagged ${counts.tagged}` }, { value: "ignored", label: `Ignored ${counts.ignored}` }, { value: "all", label: `All ${counts.all}` }]} />
              <div className="ml-auto flex flex-wrap gap-2">
                <Button variant="secondary" icon={Wand2} loading={busy === "suggest"} onClick={() => run("suggest", async () => { const r = await api<{ suggested: number; unassigned: number }>(`/api/stories/${storyId}/suggest`, { method: "POST" }); return `${r.suggested} heads matched, ${r.unassigned} left for you`; })}>Find matches</Button>
                <Button variant="secondary" icon={Sparkles} loading={busy === "tune"} onClick={() => run("tune", async () => { const t = await api<{ tunedOn: number }>(`/api/stories/${storyId}/tune`, { method: "POST" }); const r = await api<{ suggested: number; unassigned: number }>(`/api/stories/${storyId}/suggest`, { method: "POST" }); return `Tuned on ${t.tunedOn} tagged heads: ${r.suggested} matched, ${r.unassigned} left for you`; })}>Tune matching</Button>
                <Button icon={Check} loading={busy === "accept"} disabled={!counts.suggested} onClick={acceptSuggestions}>Confirm suggestions</Button>
              </div>
            </Card>

            <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface/95 p-2 backdrop-blur" aria-live="polite">
              <span className="px-2 text-sm font-medium">{sel.size} selected</span>
              <Button size="sm" disabled={!sel.size || !active} onClick={() => assign([...sel], { castId: active }, "tag")}>Tag as {castName(active) || "…"}</Button>
              <Button size="sm" variant="secondary" icon={EyeOff} disabled={!sel.size} onClick={() => assign([...sel], { ignored: true }, "ignore")}>Ignore</Button>
              <Button size="sm" variant="ghost" disabled={!sel.size} onClick={() => assign([...sel], { castId: null, ignored: false }, "clear")}>Clear</Button>
              <Button size="sm" variant="ghost" onClick={() => setSel(new Set(shown.map((h) => h.id)))}>Select all shown</Button>
              <form className="flex min-w-60 flex-1 items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!sel.size) return; void run("note", async () => { await api(`/api/stories/${storyId}/heads`, json("PATCH", { headIds: [...sel], note: comment })); setComment(""); setSel(new Set()); return comment.trim() ? "Comment saved" : "Comment cleared"; }); }}>
                <Field label="Comment on selected heads" className="min-w-0 flex-1"><input className={cn(fieldCls, "min-w-0")} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Leave empty to clear" /></Field>
                <Button type="submit" variant="secondary" icon={MessageSquare} disabled={!sel.size}>Save comment</Button>
              </form>
            </div>

            {!shown.length ? <p className="py-10 text-center text-mute">Nothing here.</p> : (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-3">
                {shown.map((h) => {
                  const c = h.castId ?? h.suggestedCastId;
                  const on = sel.has(h.id);
                  return (
                    <li key={h.id}>
                      <button onClick={() => toggle(h.id)} aria-pressed={on} aria-label={`Page ${h.page} head${h.castId ? `, tagged ${castName(h.castId)}` : h.suggestedCastId ? `, suggested ${castName(h.suggestedCastId)}` : ""}`}
                        className={cn("relative block w-full overflow-hidden rounded-2xl bg-soft p-1 text-left", on && "outline-3 outline-accent")}
                        style={c ? { border: `3px ${h.castId ? "solid" : "dashed"} ${colour.get(c)}` } : { border: "3px solid transparent" }}>
                        <img src={h.cropUrl} alt="" loading="lazy" decoding="async" width={160} height={160} className={cn("aspect-square w-full rounded-xl object-contain", h.ignored && "opacity-35")} />
                        <span className="mt-1 flex items-center justify-between gap-1 px-1 text-xs font-medium"><span>p{h.page}</span>{h.castId ? <span className="truncate">{castName(h.castId)}</span> : h.suggestedCastId ? <span className="truncate text-mute">{castName(h.suggestedCastId)}? {Math.round((h.suggestedScore ?? 0) * 100)}%</span> : h.ignored ? <span className="text-mute">ignored</span> : null}</span>
                        {h.note && <span className="absolute left-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-surface text-ink shadow-card" title={h.note}><MessageSquare className="size-3.5" aria-hidden /><span className="sr-only">Comment: {h.note}</span></span>}
                        {on && <span className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-brand text-on-brand"><Check className="size-4" aria-hidden /></span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
