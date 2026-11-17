"use client";

import { AlertTriangle, Brush, CheckCircle2, Eraser, Hand, ImagePlus, Loader2, MousePointerClick, Plus, RotateCcw, Save, Square, Trash2, Undo2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MASK_COLOR, exportMaskPng, isEmpty, replay, tintedFromUrl, type Op, type Pt, type Tool } from "@/components/tag/mask";
import { Badge, Button, Card, PageHeader, Segmented, cn, fieldCls } from "@/components/ui";
import { castColour, castVar } from "@/lib/colors";
import { notifyStoryChanged } from "@/components/story-context";

const TagCanvas = dynamic(() => import("@/components/tag/TagCanvas"), { ssr: false, loading: () => <div className="grid h-[60vh] place-items-center text-mute">Loading canvas…</div> });

type Kind = "character" | "art_text" | "fixed_person";
type Preview = { box: { left: number; top: number; width: number; height: number; ratio: string }; cropWidth: number; cropHeight: number; outputSize: string };
type SceneRow = { id: string; name: string; width: number; height: number; url: string | null; instances: number; fixedPeople: number };
type InstRow = { id: string; kind: Kind; slotKey: string; ageStage: string; view: string; originalWords: string | null; newWordsTemplate: string | null; maskUrl: string | null; preview: Preview | null };
type Detail = { scene: { id: string; name: string; width: number; height: number; url: string | null }; instances: InstRow[] };
type Draft = { id?: string; kind: Kind; slotKey: string; ageStage: string; view: string; originalWords: string; newWordsTemplate: string };

const KIND_LABEL: Record<Kind, string> = { character: "Character", art_text: "Art text", fixed_person: "Fixed person" };
const emptyDraft = (): Draft => ({ kind: "character", slotKey: "hero", ageStage: "child", view: "front", originalWords: "", newWordsTemplate: "" });

const TOOLS: { id: Tool; label: string; icon: typeof Brush; key: string }[] = [
  { id: "ai", label: "Click a head", icon: MousePointerClick, key: "A" },
  { id: "brush", label: "Brush", icon: Brush, key: "B" },
  { id: "eraser", label: "Eraser", icon: Eraser, key: "E" },
  { id: "rect", label: "Rectangle", icon: Square, key: "R" },
  { id: "pan", label: "Move", icon: Hand, key: "H" },
];

export default function TagPage() {
  const [scenes, setScenes] = useState<SceneRow[]>([]);
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [selected, setSelected] = useState<string | "new">("new");
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [tool, setTool] = useState<Tool>("ai");
  const [brushSize, setBrushSize] = useState(40);
  const [growPct, setGrowPct] = useState(12);
  const [mask, setMask] = useState<HTMLCanvasElement | null>(null);
  const [maskVersion, setMaskVersion] = useState(0);
  const [ops, setOps] = useState<Op[]>([]);
  const [others, setOthers] = useState<{ id: string; canvas: HTMLCanvasElement }[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const opsRef = useRef<Op[]>([]);
  opsRef.current = ops;

  const loadScenes = useCallback(async () => {
    const r = await fetch("/api/scenes").then((x) => x.json());
    setScenes(r.scenes);
    return r.scenes as SceneRow[];
  }, []);
  useEffect(() => { void loadScenes().then((s) => { if (s[0]) setSceneId((cur) => cur ?? s[0]!.id); }); }, [loadScenes]);

  const loadDetail = useCallback(async (id: string) => {
    const r = await fetch(`/api/scenes/${id}`);
    if (r.ok) setDetail(await r.json());
  }, []);
  useEffect(() => {
    setDetail(null);
    setSelected("new");
    if (sceneId) void loadDetail(sceneId);
  }, [sceneId, loadDetail]);

  // One mask canvas per scene; the other instances are shown tinted underneath.
  useEffect(() => {
    if (!detail) return setMask(null);
    const c = document.createElement("canvas");
    c.width = detail.scene.width;
    c.height = detail.scene.height;
    setMask(c);
    setOps([]);
    setBrushSize(Math.round(Math.max(detail.scene.width, detail.scene.height) * 0.02));
  }, [detail?.scene.id]);

  useEffect(() => {
    if (!detail) return;
    let live = true;
    void (async () => {
      const list = await Promise.all(detail.instances.filter((i) => i.id !== selected && i.maskUrl).map(async (i, n) => ({ id: i.id, canvas: await tintedFromUrl(i.maskUrl as string, castColour(n)) })));
      if (live) setOthers(list);
    })();
    return () => { live = false; };
  }, [detail, selected]);

  const commit = useCallback((next: Op[], redraw = true) => {
    setOps(next);
    if (mask && redraw) { replay(mask, next); setMaskVersion((v) => v + 1); }
  }, [mask]);

  const select = useCallback(async (inst: InstRow | "new") => {
    setMsg(null);
    if (inst === "new") {
      setSelected("new");
      setDraft(emptyDraft());
      setPreview(null);
      commit([]);
      return;
    }
    setSelected(inst.id);
    setDraft({ id: inst.id, kind: inst.kind, slotKey: inst.slotKey, ageStage: inst.ageStage, view: inst.view, originalWords: inst.originalWords ?? "", newWordsTemplate: inst.newWordsTemplate ?? "" });
    setPreview(inst.preview);
    commit(inst.maskUrl ? [{ t: "bitmap", canvas: await tintedFromUrl(inst.maskUrl, MASK_COLOR) }] : []);
  }, [commit]);

  const askOutline = async (p: { x: number; y: number }) => {
    if (!detail || !mask) return;
    setBusy(true); setMsg(null);
    const res = await fetch(`/api/scenes/${detail.scene.id}/suggest`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: body.error ?? "Could not find an outline" });
    const pts = (body.points as { x: number; y: number }[]).map((q): Pt => [q.x * mask.width, q.y * mask.height]);
    commit([...opsRef.current, { t: "poly", pts, growPct }]);
    if (!body.containsClick) setMsg({ ok: false, text: "The outline does not include the point you clicked. Click the middle of the head again, or fix it with the brush." });
  };

  const changeGrow = (v: number) => {
    setGrowPct(v);
    const i = opsRef.current.map((o) => o.t).lastIndexOf("poly");
    if (i < 0) return;
    commit(opsRef.current.map((o, k) => (k === i && o.t === "poly" ? { ...o, growPct: v } : o)));
  };

  const save = async () => {
    if (!detail || !mask) return;
    if (isEmpty(mask)) return setMsg({ ok: false, text: "The mask is empty. Click a head or paint the area first." });
    setSaving(true); setMsg(null);
    const form = new FormData();
    form.set("meta", JSON.stringify({ id: draft.id, kind: draft.kind, slotKey: draft.slotKey, ageStage: draft.ageStage, view: draft.view, originalWords: draft.originalWords, newWordsTemplate: draft.newWordsTemplate }));
    form.set("mask", await exportMaskPng(mask), "mask.png");
    const res = await fetch(`/api/scenes/${detail.scene.id}/instances`, { method: "POST", body: form });
    const body = await res.json();
    setSaving(false);
    if (!res.ok) return setMsg({ ok: false, text: body.error ?? "Could not save" });
    setPreview(body.preview);
    setMsg({ ok: true, text: body.preview ? `Saved. The model will see a ${body.preview.cropWidth}×${body.preview.cropHeight} crop (${body.preview.box.ratio}) and return ${body.preview.outputSize}.` : "Saved." });
    await loadDetail(detail.scene.id);
    await loadScenes();
    notifyStoryChanged();
    setSelected(body.id);
    setDraft((d) => ({ ...d, id: body.id }));
  };

  const remove = async () => {
    if (!detail || !draft.id || !window.confirm("Delete this instance and its mask?")) return;
    const res = await fetch(`/api/scenes/${detail.scene.id}/instances?instanceId=${draft.id}`, { method: "DELETE" });
    const body = await res.json();
    if (!res.ok) return setMsg({ ok: false, text: body.error });
    await loadDetail(detail.scene.id);
    await loadScenes();
    notifyStoryChanged();
    void select("new");
  };

  const addScene = async (file: File) => {
    const name = window.prompt("Name this scene", file.name.replace(/\.[^.]+$/, ""));
    if (!name) return;
    const form = new FormData();
    form.set("file", file); form.set("name", name);
    const res = await fetch("/api/scenes", { method: "POST", body: form });
    const body = await res.json();
    if (!res.ok) return setMsg({ ok: false, text: body.error });
    await loadScenes();
    notifyStoryChanged();
    setSceneId(body.scene.id);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement).tagName)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (opsRef.current.length) commit(opsRef.current.slice(0, -1)); return; }
      const t = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (t) setTool(t.id);
      if (e.key === "[") setBrushSize((s) => Math.max(4, Math.round(s * 0.85)));
      if (e.key === "]") setBrushSize((s) => Math.round(s * 1.18));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commit]);

  const scene = detail?.scene;
  const cropBox = preview?.box ?? null;
  const colorFor = useMemo(() => new Map(detail?.instances.filter((i) => i.id !== selected).map((i, n) => [i.id, castVar(n)])), [detail, selected]);
  const needsWords = draft.kind === "art_text";

  return (
    <>
      <PageHeader title="Tag scenes" subtitle="Click a head to get its mask, refine it with the brush and eraser, then say what it is. Every edit the app makes stays inside these masks." />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="space-y-3 !p-4 xl:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-2xl">Scenes</h2>
            <Button size="sm" variant="secondary" icon={ImagePlus} onClick={() => upload.current?.click()}>Add PNG</Button>
            <input ref={upload} type="file" accept="image/png" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void addScene(f); e.target.value = ""; }} />
          </div>
          {scenes.length === 0 && <p className="text-sm text-mute">No scenes yet. Add the original illustration as a PNG.</p>}
          <ul className="flex flex-wrap gap-2">
            {scenes.map((s) => (
              <li key={s.id}>
                <button onClick={() => setSceneId(s.id)} aria-pressed={s.id === sceneId} className={cn("w-full min-h-14 min-w-44 rounded-xl px-3 py-2 text-left transition-colors", s.id === sceneId ? "border border-brand ring-2 ring-brand" : "border border-ink/30 hover:bg-soft")}>
                  <div className="truncate font-medium">{s.name}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-mute">
                    {s.width}×{s.height}
                    {s.instances === 0 ? <Badge tone="warn" icon={AlertTriangle}>needs tagging</Badge> : <Badge tone="ok" icon={CheckCircle2}>{s.instances} tagged</Badge>}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1 rounded-xl border border-ink/30 p-1" role="toolbar" aria-label="Tools">
              {TOOLS.map((t) => (
                <button key={t.id} onClick={() => setTool(t.id)} aria-pressed={tool === t.id} title={`${t.label} (${t.key})`} className={cn("inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors md:h-10", tool === t.id ? "bg-brand text-on-brand" : "text-mute hover:text-ink")}>
                  <t.icon className="size-4" aria-hidden /> <span className="hidden sm:inline">{t.label}</span>
                </button>
              ))}
            </div>
            <Button variant="ghost" size="sm" icon={Undo2} disabled={!ops.length} onClick={() => commit(ops.slice(0, -1))} title="Undo (Ctrl/⌘ Z)">Undo</Button>
            <Button variant="ghost" size="sm" icon={RotateCcw} disabled={!ops.length} onClick={() => commit([])}>Clear</Button>
            <label className="ml-auto flex min-h-11 items-center gap-2 text-sm font-medium text-mute">Brush
              <input type="range" min={4} max={Math.max(120, Math.round((scene?.width ?? 1000) * 0.08))} value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} className="h-11 w-24 cursor-pointer accent-[var(--accent)]" aria-label="Brush size" />
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-mute" title="How far the click-to-mask outline grows beyond the head, so no hair is left outside">Margin {growPct}%
              <input type="range" min={0} max={30} value={growPct} onChange={(e) => changeGrow(Number(e.target.value))} className="h-11 w-24 cursor-pointer accent-[var(--accent)]" aria-label="Outline margin" />
            </label>
          </div>

          <div className="h-[62vh] min-h-[380px]">
            {scene?.url && mask ? (
              <TagCanvas
                sceneUrl={scene.url} width={scene.width} height={scene.height} tool={tool} brushSize={brushSize}
                maskCanvas={mask} maskVersion={maskVersion} others={others} cropBox={cropBox} busy={busy}
                onStroke={(pts, erase) => commit([...opsRef.current, { t: "stroke", erase, pts, size: brushSize }], false)}
                onRect={(r) => commit([...opsRef.current, { t: "rect", erase: false, ...r }])}
                onPoint={(p) => void askOutline(p)}
              />
            ) : (
              <div className="grid h-full place-items-center rounded-2xl border border-dashed border-line text-mute">{scenes.length ? <Loader2 className="size-5 animate-spin" aria-hidden /> : "Add a scene to start tagging."}</div>
            )}
          </div>
          <p className="text-xs text-mute">Scroll to zoom. Hold Space or use Move to pan. Keys: A click, B brush, E eraser, R rectangle, [ ] brush size, Ctrl/⌘ Z undo. Dashed blue box: the crop the model will see.</p>
        </div>

        <Card className="h-fit space-y-4 !p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-2xl">Instances</h2>
            <Button size="sm" variant="secondary" icon={Plus} onClick={() => void select("new")}>New</Button>
          </div>
          <ul className="space-y-1.5">
            {detail?.instances.map((i) => (
              <li key={i.id}>
                <button onClick={() => void select(i)} className={cn("flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors", selected === i.id ? "border border-brand ring-2 ring-brand" : "border border-ink/30 hover:bg-soft")}>
                  <span className="size-3 shrink-0 rounded-full" style={{ background: colorFor.get(i.id) ?? "var(--mask)" }} aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-medium">{KIND_LABEL[i.kind]}{i.kind === "character" ? ` · ${i.ageStage} · ${i.view}` : i.kind === "art_text" ? ` · “${i.originalWords}”` : ""}</span>
                </button>
              </li>
            ))}
            {detail && detail.instances.length === 0 && <li className="text-sm text-mute">Nothing tagged yet.</li>}
          </ul>

          <div className="space-y-3 border-t border-line pt-4">
            <h3 className="font-medium">{selected === "new" ? "New instance" : "Edit instance"}</h3>
            <Segmented id="kind" label="Instance kind" value={draft.kind} onChange={(k) => setDraft({ ...draft, kind: k })} options={[{ value: "character", label: "Character" }, { value: "art_text", label: "Art text" }, { value: "fixed_person", label: "Fixed" }]} className="w-full" />
            {draft.kind === "fixed_person" && <p className="text-xs text-mute">A real person who must never change (a teammate, a coach). No edit mask may touch this one.</p>}
            {draft.kind !== "fixed_person" && (
              <label className="block text-sm"><span className="mb-1 block font-medium text-mute">Character slot</span>
                <input className={cn(fieldCls, "w-full")} value={draft.slotKey} onChange={(e) => setDraft({ ...draft, slotKey: e.target.value })} />
              </label>
            )}
            {draft.kind === "character" && (
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-sm"><span className="mb-1 block font-medium text-mute">Age stage</span>
                  <select className={cn(fieldCls, "w-full")} value={draft.ageStage} onChange={(e) => setDraft({ ...draft, ageStage: e.target.value })}>{["child", "teen", "adult"].map((a) => <option key={a}>{a}</option>)}</select></label>
                <label className="block text-sm"><span className="mb-1 block font-medium text-mute">View</span>
                  <select className={cn(fieldCls, "w-full")} value={draft.view} onChange={(e) => setDraft({ ...draft, view: e.target.value })}>{["front", "side", "back"].map((a) => <option key={a}>{a}</option>)}</select></label>
              </div>
            )}
            {needsWords && (
              <>
                <label className="block text-sm"><span className="mb-1 block font-medium text-mute">Words drawn now</span>
                  <input className={cn(fieldCls, "w-full")} placeholder="ALI 7" value={draft.originalWords} onChange={(e) => setDraft({ ...draft, originalWords: e.target.value })} /></label>
                <label className="block text-sm"><span className="mb-1 block font-medium text-mute">New words</span>
                  <input className={cn(fieldCls, "w-full")} placeholder="{HERO} 7" value={draft.newWordsTemplate} onChange={(e) => setDraft({ ...draft, newWordsTemplate: e.target.value })} />
                  <span className="mt-1 block text-xs text-mute">{"{HERO}"} is the child's name in capitals, {"{hero}"} as typed.</span></label>
              </>
            )}

            {preview && (
              <div className="rounded-2xl bg-soft p-3 text-sm">
                <div className="font-medium">What the model will see</div>
                <div className="text-mute">Crop {preview.cropWidth}×{preview.cropHeight} px, ratio {preview.box.ratio}, output {preview.outputSize}</div>
              </div>
            )}

            <AnimatePresence>
              {msg && (
                <motion.p initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="status" className={cn("flex gap-2 rounded-2xl p-3 text-sm font-medium", msg.ok ? "bg-ok/15 text-ok" : "bg-bad/15 text-bad")}>
                  {msg.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />}{msg.text}
                </motion.p>
              )}
            </AnimatePresence>

            <div className="flex gap-2">
              <Button icon={Save} loading={saving} disabled={!detail} onClick={save} className="flex-1">Save instance</Button>
              {draft.id && <Button variant="secondary" icon={Trash2} onClick={remove} aria-label="Delete instance" className="!px-4" />}
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
