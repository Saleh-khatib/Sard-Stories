"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, History, Loader2, PlugZap, RotateCcw, Save, Search, XCircle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SettingField } from "@/components/settings/SettingField";
import { Badge, Button, Card, Inspector, PageHeader, Segmented, StatusPill, cn, fieldCls } from "@/components/ui";
import { SPRING, tween } from "@/lib/motion";
import { changedPaths, getAt, leafPaths, same, setAt } from "@/settings/diff";
import { ATOMIC_PATHS, FIELD_META, TAB_META, labelOf } from "@/settings/meta";
import { SETTINGS_TABS, type SettingsTab } from "@/settings/constants";
import type { M1Settings } from "@/settings/schema";

type CheckRow = { model: string; kind: string; ok: boolean; detail: string; ms: number; costUsd: number };
type Conn = { project: string; location: string; credentials: string };
type Version = { version: number; createdAt: string; note: string | null; active: boolean; changed: string[] };

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error("Request failed"), { body: j });
  return j as T;
}

export default function SettingsPage() {
  const qc = useQueryClient();
  const [saved, setSaved] = useState<M1Settings | null>(null);
  const [draft, setDraft] = useState<M1Settings | null>(null);
  const [defaults, setDefaults] = useState<M1Settings | null>(null);
  const [tab, setTab] = useState<SettingsTab>("connection");
  // Other screens link to a tab (?tab=text from a PDF import that needs fonts).
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t && (SETTINGS_TABS as readonly string[]).includes(t)) setTab(t as SettingsTab);
  }, []);
  const [query, setQuery] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [armReset, setArmReset] = useState(false);
  const [check, setCheck] = useState<CheckRow[] | "running" | null>(null);
  const conn = useQuery({ queryKey: ["vertex-status"], queryFn: () => getJson<Conn>("/api/vertex/status") });
  const versions = useQuery({ queryKey: ["settings-versions"], queryFn: () => getJson<{ versions: Version[] }>("/api/settings/versions").then((r) => r.versions), enabled: historyOpen });

  const load = useCallback(async () => {
    const r = await getJson<{ settings: M1Settings; defaults: M1Settings }>("/api/settings");
    setSaved(r.settings); setDraft(r.settings); setDefaults(r.defaults); setErrors({});
  }, []);
  useEffect(() => { void load(); }, [load]);

  const paths = useMemo(() => (defaults ? leafPaths(defaults, ATOMIC_PATHS).filter((p) => p !== "version") : []), [defaults]);
  const unsaved = useMemo(() => (saved && draft ? changedPaths(saved, draft, ATOMIC_PATHS) : []), [saved, draft]);
  const dirty = unsaved.length > 0;

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => setArmReset(false), [tab]);

  if (!saved || !draft || !defaults) return <div className="flex items-center gap-2 text-mute"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</div>;

  const q = query.trim().toLowerCase();
  const shown = q
    ? paths.filter((p) => `${labelOf(p)} ${FIELD_META[p]?.hint ?? ""} ${FIELD_META[p]?.section ?? ""} ${p}`.toLowerCase().includes(q))
    : paths.filter((p) => p.startsWith(`${tab}.`));
  // Group into sections: by tab while searching, by the field's section otherwise.
  const groups: { title: string | null; paths: string[] }[] = [];
  for (const p of shown) {
    const title = q ? TAB_META[p.split(".")[0] as SettingsTab].label : FIELD_META[p]?.section ?? null;
    const last = groups[groups.length - 1];
    if (last && last.title === title) last.paths.push(p); else groups.push({ title, paths: [p] });
  }
  const tabChanged = (t: SettingsTab) => paths.some((p) => p.startsWith(`${t}.`) && !same(getAt(draft, p), getAt(defaults, p)));
  const tabUnsaved = (t: SettingsTab) => unsaved.some((p) => p.startsWith(`${t}.`));

  const save = async () => {
    setSaving(true); setMsg(null); setErrors({});
    try {
      const r = await getJson<{ settings: M1Settings }>("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) });
      setSaved(r.settings); setDraft(r.settings);
      setMsg({ ok: true, text: `Saved as version ${r.settings.version}. Past renders keep the version they ran with.` });
      void qc.invalidateQueries({ queryKey: ["settings-versions"] });
      void qc.invalidateQueries({ queryKey: ["vertex-status"] });
    } catch (e) {
      // "generation.temperature: Too big" -> shown under that field.
      const list = ((e as { body?: { error?: string[] } }).body?.error ?? ["Could not save"]) as string[];
      const byPath: Record<string, string> = {};
      for (const line of list) {
        const i = line.indexOf(": ");
        if (i <= 0) continue;
        // A field inside a table or list ("text.styles.1.sizePt") is shown under the table, saying which row.
        const path = line.slice(0, i), atomic = ATOMIC_PATHS.find((x) => path.startsWith(`${x}.`));
        if (!atomic) { byPath[path] = line.slice(i + 2); continue; }
        const [row, ...field] = path.slice(atomic.length + 1).split(".");
        byPath[atomic] = `${/^\d+$/.test(row!) ? `Row ${Number(row) + 1}` : row}${field.length ? `, ${field.join(".")}` : ""}: ${line.slice(i + 2)}`;
      }
      setErrors(byPath);
      const first = Object.keys(byPath)[0];
      if (first && !q) setTab(first.split(".")[0] as SettingsTab);
      setMsg({ ok: false, text: Object.keys(byPath).length ? `${Object.keys(byPath).length} ${Object.keys(byPath).length === 1 ? "setting needs" : "settings need"} fixing before saving.` : list.join(" · ") });
    } finally { setSaving(false); }
  };

  const restore = async (v: number) => {
    const r = await getJson<{ settings: M1Settings }>(`/api/settings/versions/${v}/restore`, { method: "POST" });
    setSaved(r.settings); setDraft(r.settings); setErrors({});
    setMsg({ ok: true, text: `Version ${v} restored as version ${r.settings.version}.` });
    void qc.invalidateQueries({ queryKey: ["settings-versions"] });
  };

  const runCheck = async () => {
    setCheck("running");
    const body = await fetch("/api/vertex/check", { method: "POST" }).then((r) => r.json()).catch(() => ({ error: "failed" }));
    setCheck(body.results ?? [{ model: "connection", kind: "-", ok: false, detail: body.error ?? "failed", ms: 0, costUsd: 0 }]);
  };

  return (
    <>
      <PageHeader
        title="Settings"
        subtitle={`Version ${saved.version} is in use. Saving adds a new version; nothing is overwritten.`}
        actions={<Button variant="ghost" icon={History} onClick={() => setHistoryOpen((v) => !v)} aria-expanded={historyOpen}>Version history</Button>}
      />

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-end">
        <label className="grid gap-1.5 text-sm font-medium lg:w-72 lg:shrink-0">
          Find a setting
          <span className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-mute" aria-hidden />
            <input type="search" className={cn(fieldCls, "w-full pl-9 font-normal")} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="For example seed or OCR" />
          </span>
        </label>
        <div className={cn("min-w-0 transition-opacity", q && "opacity-40")} inert={q ? true : undefined}>
          <Segmented id="settings-tabs" semantics="tabs" label="Settings sections" value={tab} onChange={setTab} className="max-w-full"
            options={SETTINGS_TABS.map((t) => ({ value: t, label: `${TAB_META[t].label}${tabUnsaved(t) ? " •" : ""}` }))} />
        </div>
      </div>

      <div className={cn("grid items-start gap-5", historyOpen && "xl:grid-cols-[minmax(0,1fr)_22rem]")}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={q ? "search" : tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={tween("fast")}>
            <Card className="!py-2">
              {q ? (
                <p className="py-3 text-sm text-mute">{shown.length ? `${shown.length} ${shown.length === 1 ? "setting matches" : "settings match"} “${query.trim()}”.` : `No setting matches “${query.trim()}”.`}</p>
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <p className="max-w-2xl text-sm text-mute">{TAB_META[tab].intro}</p>
                  {tabChanged(tab) && (armReset ? (
                    <span className="flex flex-wrap items-center gap-2 text-sm" role="alert">
                      Put every {TAB_META[tab].label} setting back to its default?
                      <Button size="sm" variant="danger" onClick={() => { let next = draft; for (const p of paths.filter((x) => x.startsWith(`${tab}.`))) next = setAt(next, p, getAt(defaults, p)); setDraft(next); setArmReset(false); }}>Reset</Button>
                      <Button size="sm" variant="ghost" onClick={() => setArmReset(false)}>Keep</Button>
                    </span>
                  ) : <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setArmReset(true)}>Reset {TAB_META[tab].label} to defaults</Button>)}
                </div>
              )}

              {!q && tab === "connection" && (
                <div className="grid gap-3 border-t border-line py-4">
                  <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-3">
                    {([["Project in use", conn.data?.project || "not set"], ["Location in use", conn.data?.location ?? "…"], ["Credentials", conn.data?.credentials ?? "…"]] as const).map(([k, v]) => (
                      <div key={k}><dt className="text-xs font-medium text-mute">{k}</dt><dd className="font-medium">{v}</dd></div>
                    ))}
                  </dl>
                  <p className="text-sm text-mute">Locally the server uses <code className="rounded bg-soft px-1 font-mono text-xs">gcloud auth application-default login</code>; on a server, set GOOGLE_APPLICATION_CREDENTIALS in its environment.</p>
                  <div><Button variant="secondary" icon={PlugZap} loading={check === "running"} onClick={runCheck}>Test connection</Button> <span className="ml-2 text-sm text-mute">One tiny request per model.</span></div>
                  {Array.isArray(check) && (
                    <ul className="divide-y divide-line">
                      {check.map((r) => (
                        <li key={r.model + r.kind} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                          <span className="font-mono">{r.model}</span><span className="text-mute">{r.kind}</span>
                          <StatusPill status={r.ok ? "ok" : "bad"}>{r.ok ? "available" : "failed"}</StatusPill>
                          <span className="text-mute">{r.detail}</span>
                          <span className="ml-auto tabular-nums text-mute">{(r.ms / 1000).toFixed(1)}s · ${r.costUsd.toFixed(3)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {groups.map((g, i) => (
                <section key={`${g.title}-${i}`} aria-label={g.title ?? TAB_META[tab].label} className="border-t border-line">
                  {g.title && <h2 className="pt-5 text-sm font-semibold uppercase tracking-wider text-mute">{g.title}</h2>}
                  <div className="divide-y divide-line">
                    {g.paths.map((p) => (
                      <SettingField key={p} path={p} value={getAt(draft, p)} def={getAt(defaults, p)}
                        changedFromDefault={!same(getAt(draft, p), getAt(defaults, p))} unsaved={unsaved.includes(p)} error={errors[p]}
                        fallback={p === "connection.project" ? conn.data?.project || undefined : p === "connection.location" ? conn.data?.location : undefined}
                        models={Object.keys(draft.models.prices)}
                        onChange={(v) => { setDraft(setAt(draft, p, v)); setMsg(null); if (errors[p]) setErrors(({ [p]: _x, ...rest }) => { void _x; return rest; }); }} />
                    ))}
                  </div>
                </section>
              ))}
            </Card>
          </motion.div>
        </AnimatePresence>

        <AnimatePresence>
          {historyOpen && (
            <Inspector title="Version history" onClose={() => setHistoryOpen(false)} className="xl:sticky xl:top-4">
              {versions.isPending ? <p className="text-sm text-mute">Loading…</p> : (
                <ol className="grid divide-y divide-line">
                  {(versions.data ?? []).map((v) => <VersionItem key={v.version} v={v} onRestore={() => void restore(v.version)} disabled={dirty} />)}
                </ol>
              )}
              {dirty && <p className="mt-3 text-xs text-mute">Save or discard your changes before restoring a version.</p>}
            </Inspector>
          )}
        </AnimatePresence>
      </div>

      <div className="sticky bottom-20 z-30 mt-5 md:bottom-4">
        <AnimatePresence>
          {(dirty || msg) && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 16 }} transition={SPRING.soft} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-pop" role="status">
              {dirty && (
                <>
                  <Button icon={Save} loading={saving} onClick={() => void save()}>Save as version {saved.version + 1}</Button>
                  <Button variant="ghost" onClick={() => { setDraft(saved); setErrors({}); setMsg(null); }}>Discard</Button>
                  <span className="min-w-0 flex-1 truncate text-sm text-mute">{unsaved.length} unsaved: {unsaved.map(labelOf).join(", ")}</span>
                </>
              )}
              {msg && <span className={cn("flex items-center gap-1.5 text-sm font-medium", msg.ok ? "text-ok" : "text-bad")}>{msg.ok ? <CheckCircle2 className="size-4" aria-hidden /> : <XCircle className="size-4" aria-hidden />}{msg.text}</span>}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <datalist id="settings-models">{Object.keys(draft.models.prices).map((m) => <option key={m} value={m} />)}</datalist>
    </>
  );
}

function VersionItem({ v, onRestore, disabled }: { v: Version; onRestore: () => void; disabled: boolean }) {
  const [armed, setArmed] = useState(false);
  const shown = v.changed.slice(0, 4).map(labelOf);
  return (
    <li className="grid gap-1 py-3 text-sm">
      <div className="flex items-center gap-2">
        <span className="font-medium tabular-nums">Version {v.version}</span>
        {v.active && <Badge tone="ok" icon={CheckCircle2}>in use</Badge>}
        <span className="ml-auto text-xs text-mute">{new Date(v.createdAt).toLocaleString()}</span>
      </div>
      {v.note && <p className="text-xs text-mute">{v.note}</p>}
      <p className="text-xs text-mute">{v.changed.length ? `Changed ${shown.join(", ")}${v.changed.length > 4 ? ` and ${v.changed.length - 4} more` : ""}` : "No changes from the version before"}</p>
      {!v.active && (armed ? (
        <span className="flex flex-wrap items-center gap-2" role="alert">
          <Button size="sm" variant="secondary" onClick={() => { setArmed(false); onRestore(); }}>Restore as a new version</Button>
          <Button size="sm" variant="ghost" onClick={() => setArmed(false)}>Cancel</Button>
        </span>
      ) : <Button size="sm" variant="ghost" icon={RotateCcw} disabled={disabled} onClick={() => setArmed(true)} className="justify-self-start">Restore</Button>)}
    </li>
  );
}
