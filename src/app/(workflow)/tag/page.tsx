"use client";

import { Brush, ChevronLeft, ChevronRight, Eraser, Hand, ImagePlus, Keyboard, Layers, MousePointerClick, RotateCcw, Square, Undo2, Users } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStories, useStoryDetail } from "@/components/cast/data";
import { people } from "@/components/cast/model";
import { Filmstrip, type Pick } from "@/components/scenes/Filmstrip";
import { InstancePanel, emptyDraft, instanceLabel, type CastOption, type Draft } from "@/components/scenes/InstancePanel";
import { pageStatus, previewUrl, useAddScene, useDeleteInstance, useImportCast, useOpenPage, useOtherScenes, useSaveInstance, useSceneDetail, useStoryPages, type InstRow, type Preview, type Skipped } from "@/components/scenes/data";
import { useStoryId } from "@/components/story-context";
import { MASK_COLOR, cachedTint, exportMaskPng, forgetMask, isEmpty, replay, type Op, type Pt, type Tool } from "@/components/tag/mask";
import { Button, EmptyState, IconButton, Kbd, PageHeader, Segmented, cn } from "@/components/ui";
import { castColour, castVar } from "@/lib/colors";
import { fadeScale } from "@/lib/motion";

const TagCanvas = dynamic(() => import("@/components/tag/TagCanvas"), { ssr: false, loading: () => <div className="grid h-full place-items-center text-mute">Loading the canvas…</div> });

const TOOLS: { id: Tool; label: string; icon: typeof Brush; key: string }[] = [
  { id: "ai", label: "Click a head", icon: MousePointerClick, key: "A" },
  { id: "brush", label: "Brush", icon: Brush, key: "B" },
  { id: "eraser", label: "Eraser", icon: Eraser, key: "E" },
  { id: "rect", label: "Rectangle", icon: Square, key: "R" },
  { id: "pan", label: "Move", icon: Hand, key: "H" },
];
const KEYS: [string, string][] = [["A B E R H", "Tools"], ["[ ]", "Brush size"], ["Space", "Hold to pan"], ["F", "Fit to window"], ["⌘Z", "Undo"], ["⌘S", "Save instance"], ["N", "New instance"], ["PgUp PgDn", "Previous / next page"]];
type Show = "characters" | "all" | "other";
type Msg = { ok: boolean; text: string } | null;
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable);
const skippedText = (s: Skipped[]) => (s.length ? ` Skipped ${s.map((x) => `${x.name} (${x.reason})`).join("; ")}.` : "");

export default function ScenesPage() {
  return <Suspense><Scenes /></Suspense>;
}

function Scenes() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const stories = useStories();
  const ids = useMemo(() => stories.data?.map((s) => s.id) ?? null, [stories.data]);
  const [storyId] = useStoryId(ids);
  const pages = useStoryPages(storyId);
  const others = useOtherScenes();
  const story = useStoryDetail(storyId);
  const openPage = useOpenPage(storyId);
  const importCast = useImportCast(storyId);
  const saveInst = useSaveInstance(storyId);
  const delInst = useDeleteInstance(storyId);
  const addScene = useAddScene();

  // What to show: pages with tagged characters (the work), every page, or the scenes added on their own.
  const anyTagged = !!pages.data?.some((p) => p.taggedHeads > 0);
  const [show, setShow] = useState<Show | null>(null);
  const sceneParam = params.get("scene");
  const mode: Show = show ?? (sceneParam || (pages.data && !pages.data.length) ? "other" : anyTagged ? "characters" : "all");
  const stripPages = mode === "other" ? null : (pages.data ?? []).filter((p) => mode === "all" || p.taggedHeads > 0 || p.characters > 0);
  const stripOthers = mode === "other" ? others.data ?? [] : null;

  // The picked page (?page=12) or other scene (?scene=id) lives in the URL with the story.
  const pick: Pick | null = sceneParam ? { scene: sceneParam } : params.get("page") ? { page: Number(params.get("page")) } : null;
  const setPick = useCallback((p: Pick) => {
    const q = new URLSearchParams(params.toString());
    q.delete("page"); q.delete("scene");
    if ("page" in p) q.set("page", String(p.page)); else q.set("scene", p.scene);
    router.replace(`${path}?${q.toString()}`, { scroll: false });
  }, [params, path, router]);

  // Nothing picked yet: the first page still to do, else the first one shown.
  useEffect(() => {
    if (pick) return;
    if (stripPages?.length) setPick({ page: (stripPages.find((p) => pageStatus(p) === "todo") ?? stripPages[0]!).number });
    else if (stripOthers?.length) setPick({ scene: stripOthers[0]!.id });
  }, [pick, stripPages, stripOthers, setPick]);

  const pageRow = pick && "page" in pick ? pages.data?.find((p) => p.number === pick.page) ?? null : null;
  const sceneId = pick && "scene" in pick ? pick.scene : pageRow?.sceneId ?? null;

  const [msg, setMsg] = useState<Msg>(null);
  const fail = (e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });

  // A page with tagged characters opens as a scene on its own, with its Cast heads brought in.
  const tried = useRef(new Set<string>());
  useEffect(() => {
    if (!pageRow || pageRow.sceneId || pageRow.taggedHeads === 0 || tried.current.has(pageRow.pageId)) return;
    tried.current.add(pageRow.pageId);
    openPage.mutate(pageRow.pageId, { onSuccess: (r) => setMsg({ ok: true, text: `Opened page ${pageRow.number}: ${r.added} ${r.added === 1 ? "head" : "heads"} brought in from Cast.${skippedText(r.skipped)}` }), onError: fail });
  }, [pageRow, openPage]);

  const detail = useSceneDetail(sceneId);
  const d = detail.data?.scene.id === sceneId ? detail.data : undefined;
  const linked = !!d?.scene.storyPageId;

  // Cast: the characters a story page can use, and one colour per person shared with the Cast screen.
  const persons = useMemo(() => people(story.data?.cast ?? []), [story.data]);
  const castOptions: CastOption[] | null = useMemo(() => (linked ? persons.flatMap((p): CastOption[] => (p.ages.length ? p.ages.map((a) => ({ id: a.id, label: a.name, tag: p.person.tag, stage: a.ageStage ?? "child" })) : [{ id: p.person.id, label: p.person.name, tag: p.person.tag, stage: null }])) : null), [linked, persons]);
  const castLabel = useCallback((tag: string, stage: string) => castOptions?.find((o) => o.tag === tag && (o.stage === null || o.stage === stage))?.label ?? null, [castOptions]);
  const colourIndex = useCallback((i: InstRow, n: number) => { const k = i.kind === "character" ? persons.findIndex((p) => p.person.tag === i.slotKey) : -1; return k >= 0 ? k : persons.length + n; }, [persons]);

  // Canvas state.
  const [selected, setSelected] = useState<string | "new">("new");
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [tool, setTool] = useState<Tool>("ai");
  const [brushSize, setBrushSize] = useState(40);
  const [growPct, setGrowPct] = useState(12);
  const [mask, setMask] = useState<HTMLCanvasElement | null>(null);
  const [maskVersion, setMaskVersion] = useState(0);
  const [ops, setOps] = useState<Op[]>([]);
  const [otherMasks, setOtherMasks] = useState<{ id: string; canvas: HTMLCanvasElement }[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const opsRef = useRef<Op[]>([]);
  opsRef.current = ops;
  const upload = useRef<HTMLInputElement>(null);

  // One mask canvas per scene.
  useEffect(() => {
    if (!d) return setMask(null);
    const c = document.createElement("canvas");
    c.width = d.scene.width;
    c.height = d.scene.height;
    setMask(c);
    setOps([]);
    setSelected("new");
    setPreview(null);
    setBrushSize(Math.round(Math.max(d.scene.width, d.scene.height) * 0.02));
  }, [d?.scene.id]);
  // A new scene starts a fresh draft. Messages are cleared when the operator picks another page, not here,
  // so "Opened page 12: 2 heads brought in" survives the scene arriving.
  useEffect(() => { setDraft(emptyDraft(persons[0]?.person.tag ?? "hero")); }, [sceneId, persons]);

  // The other instances show tinted underneath, from the cache.
  useEffect(() => {
    if (!d) return;
    let live = true;
    void Promise.all(d.instances.map(async (i, n) => (i.id === selected || !i.maskUrl ? null : { id: i.id, canvas: await cachedTint(i.maskUrl, castColour(colourIndex(i, n))) })))
      .then((list) => { if (live) setOtherMasks(list.filter((x): x is { id: string; canvas: HTMLCanvasElement } => !!x)); });
    return () => { live = false; };
  }, [d, selected, colourIndex]);

  const commit = useCallback((next: Op[], redraw = true) => {
    setOps(next);
    if (mask && redraw) { replay(mask, next); setMaskVersion((v) => v + 1); }
  }, [mask]);

  const select = useCallback(async (inst: InstRow | "new") => {
    setMsg(null);
    if (inst === "new") {
      setSelected("new");
      setDraft(emptyDraft(persons[0]?.person.tag ?? "hero"));
      setPreview(null);
      commit([]);
      return;
    }
    setSelected(inst.id);
    setDraft({ id: inst.id, kind: inst.kind, slotKey: inst.slotKey, ageStage: inst.ageStage, view: inst.view, originalWords: inst.originalWords ?? "", newWordsTemplate: inst.newWordsTemplate ?? "" });
    setPreview(inst.preview);
    commit(inst.maskUrl ? [{ t: "bitmap", canvas: await cachedTint(inst.maskUrl, MASK_COLOR) }] : []);
  }, [commit, persons]);

  const askOutline = async (p: { x: number; y: number }) => {
    if (!d || !mask) return;
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(`/api/scenes/${d.scene.id}/suggest`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) });
      const body = await res.json();
      if (!res.ok) return setMsg({ ok: false, text: body.error ?? "Could not find an outline" });
      const pts = (body.points as { x: number; y: number }[]).map((q): Pt => [q.x * mask.width, q.y * mask.height]);
      commit([...opsRef.current, { t: "poly", pts, growPct }]);
      if (!body.containsClick) setMsg({ ok: false, text: "The outline does not include the point you clicked. Click the middle of the head again, or fix it with the brush." });
    } finally { setBusy(false); }
  };

  const changeGrow = (v: number) => {
    setGrowPct(v);
    const i = opsRef.current.map((o) => o.t).lastIndexOf("poly");
    if (i >= 0) commit(opsRef.current.map((o, k) => (k === i && o.t === "poly" ? { ...o, growPct: v } : o)));
  };

  const save = async () => {
    if (!d || !mask) return;
    if (isEmpty(mask)) return setMsg({ ok: false, text: "The mask is empty. Click a head or paint the area first." });
    setMsg(null);
    const meta = { id: draft.id, kind: draft.kind, slotKey: draft.slotKey, ageStage: draft.ageStage, view: draft.view, originalWords: draft.originalWords, newWordsTemplate: draft.newWordsTemplate };
    saveInst.mutate({ sceneId: d.scene.id, meta, mask: await exportMaskPng(mask) }, {
      onSuccess: (r) => {
        if (r.maskUrl) forgetMask(r.maskUrl);
        setPreview(r.preview);
        setSelected(r.id);
        setDraft((x) => ({ ...x, id: r.id }));
        setMsg({ ok: true, text: "Saved." });
      },
      onError: fail,
    });
  };

  const remove = () => {
    if (!d || !draft.id) return;
    const url = d.instances.find((i) => i.id === draft.id)?.maskUrl;
    delInst.mutate({ sceneId: d.scene.id, id: draft.id }, { onSuccess: () => { if (url) forgetMask(url); void select("new"); setMsg({ ok: true, text: "Deleted." }); }, onError: fail });
  };

  // Previous and next page within the strip.
  const step = useCallback((dir: 1 | -1) => {
    if (!stripPages?.length || !pick || !("page" in pick)) return;
    const i = stripPages.findIndex((p) => p.number === pick.page);
    const next = stripPages[Math.min(stripPages.length - 1, Math.max(0, i + dir))];
    if (next) setPick({ page: next.number });
  }, [stripPages, pick, setPick]);

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (opsRef.current.length) commit(opsRef.current.slice(0, -1)); return; }
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); void saveRef.current(); return; }
      if (mod || e.altKey) return;
      if (e.key === "PageDown") { e.preventDefault(); step(1); return; }
      if (e.key === "PageUp") { e.preventDefault(); step(-1); return; }
      if (e.key.toLowerCase() === "n") { void select("new"); return; }
      const t = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (t) setTool(t.id);
      if (e.key === "[") setBrushSize((s) => Math.max(4, Math.round(s * 0.85)));
      if (e.key === "]") setBrushSize((s) => Math.round(s * 1.18));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commit, step, select]);

  const title = d ? (pageRow ? `Page ${pageRow.number}` : d.scene.name) : pageRow ? `Page ${pageRow.number}` : "";
  const cropBox = preview?.box ?? null;
  const counts = { characters: pages.data?.filter((p) => p.taggedHeads > 0 || p.characters > 0).length ?? 0, all: pages.data?.length ?? 0, other: others.data?.length ?? 0 };

  return (
    <div>
      <PageHeader
        title="Scenes"
        subtitle="Mark what changes on each page. Every edit the app makes stays inside these masks."
        actions={mode === "other" ? (
          <>
            <Button variant="ghost" icon={ImagePlus} loading={addScene.isPending} onClick={() => upload.current?.click()}>Add a PNG scene</Button>
            <input ref={upload} type="file" accept="image/png" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) addScene.mutate({ file: f, name: f.name.replace(/\.[^.]+$/, "") }, { onSuccess: (s) => setPick({ scene: s.id }), onError: fail }); }} />
          </>
        ) : undefined}
      />

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Segmented id="scenes-show" label="Show" value={mode} onChange={(v) => {
          setShow(v);
          setMsg(null);
          // Switching lists picks the first thing in the new list, unless the current pick is in it too.
          if (v === "other") { if (others.data?.[0] && !(pick && "scene" in pick)) setPick({ scene: others.data[0].id }); return; }
          const list = (pages.data ?? []).filter((p) => v === "all" || p.taggedHeads > 0 || p.characters > 0);
          if (list.length && !(pick && "page" in pick && list.some((p) => p.number === pick.page))) setPick({ page: (list.find((p) => pageStatus(p) === "todo") ?? list[0]!).number });
        }} options={[
          { value: "characters", label: `With characters ${counts.characters}` }, { value: "all", label: `All pages ${counts.all}` }, { value: "other", label: `Other scenes ${counts.other}` }]} />
      </div>
      {mode === "characters" && !anyTagged ? (
        <EmptyState icon={Users} className="mb-4 py-8">No heads are tagged in Cast yet. Tag them there and their pages appear here with their masks ready.</EmptyState>
      ) : (
        <Filmstrip pages={stripPages} others={stripOthers} picked={pick} onPick={(p) => { setPick(p); setMsg(null); }} />
      )}

      {pick && (
        <div className="mt-4 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {"page" in pick && (
                <div className="flex items-center gap-1">
                  <IconButton icon={ChevronLeft} label="Previous page" shortcut="PageUp" onClick={() => step(-1)} />
                  <h2 className="min-w-20 text-center text-lg tabular-nums">{title}</h2>
                  <IconButton icon={ChevronRight} label="Next page" shortcut="PageDown" onClick={() => step(1)} />
                </div>
              )}
              {"scene" in pick && <h2 className="text-lg">{title}</h2>}
              {linked && d && (
                <Button size="sm" variant="ghost" icon={Users} loading={importCast.isPending} onClick={() => importCast.mutate(d.scene.id, { onSuccess: (r) => setMsg({ ok: true, text: `${r.added} ${r.added === 1 ? "head" : "heads"} brought in from Cast.${skippedText(r.skipped)}` }), onError: fail })}>
                  Bring in Cast heads
                </Button>
              )}
            </div>

            {d && mask ? (
              <>
                <div className="mb-2 flex flex-wrap items-center gap-1 border-y border-line py-1.5" role="toolbar" aria-label="Masking tools">
                  {TOOLS.map((t) => (
                    <button key={t.id} type="button" onClick={() => setTool(t.id)} aria-pressed={tool === t.id} title={`${t.label} (${t.key})`} aria-keyshortcuts={t.key}
                      className={cn("inline-flex h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors md:pointer-fine:h-9", tool === t.id ? "bg-soft text-ink shadow-[inset_0_-2px_0_var(--brand)]" : "text-mute hover:text-ink")}>
                      <t.icon className="size-4" aria-hidden /><span className="hidden 2xl:inline">{t.label}</span>
                    </button>
                  ))}
                  <span className="mx-1 h-6 w-px bg-line" aria-hidden />
                  <IconButton icon={Undo2} label="Undo" shortcut="Control+Z" disabled={!ops.length} onClick={() => commit(ops.slice(0, -1))} />
                  <IconButton icon={RotateCcw} label="Clear the mask" disabled={!ops.length} onClick={() => commit([])} />
                  {(tool === "brush" || tool === "eraser") && (
                    <label className="flex min-h-11 items-center gap-2 px-1 text-sm font-medium text-mute">Size
                      <input type="range" min={4} max={Math.max(120, Math.round(d.scene.width * 0.08))} value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} className="h-11 w-28 cursor-pointer accent-[var(--accent)]" />
                      <span className="w-10 tabular-nums text-ink">{brushSize}px</span>
                    </label>
                  )}
                  {tool === "ai" && (
                    <label className="flex min-h-11 items-center gap-2 px-1 text-sm font-medium text-mute" title="How far the outline grows beyond the head, so no hair is left outside">Margin
                      <input type="range" min={0} max={30} value={growPct} onChange={(e) => changeGrow(Number(e.target.value))} className="h-11 w-28 cursor-pointer accent-[var(--accent)]" />
                      <span className="w-10 tabular-nums text-ink">{growPct}%</span>
                    </label>
                  )}
                  <div className="relative ml-auto">
                    <IconButton icon={Keyboard} label="Keyboard shortcuts" active={keysOpen} onClick={() => setKeysOpen((v) => !v)} aria-expanded={keysOpen} />
                    <AnimatePresence>
                      {keysOpen && (
                        <motion.dl variants={fadeScale} initial="hidden" animate="show" exit="exit" className="absolute right-0 top-12 z-30 grid w-64 grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-xl border border-line bg-surface p-3 text-sm shadow-pop">
                          {KEYS.map(([k, what]) => <div key={k} className="contents"><dt className="flex flex-wrap gap-1">{k.split(" ").map((x) => <Kbd key={x}>{x}</Kbd>)}</dt><dd className="text-mute">{what}</dd></div>)}
                        </motion.dl>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
                <div className="h-[62vh] min-h-[420px] xl:h-[calc(100dvh-17rem)]">
                  <TagCanvas
                    sceneUrl={d.scene.url ?? ""}
                    width={d.scene.width} height={d.scene.height} tool={tool} brushSize={brushSize}
                    maskCanvas={mask} maskVersion={maskVersion} others={otherMasks} cropBox={cropBox} busy={busy}
                    onStroke={(pts, erase) => commit([...opsRef.current, { t: "stroke", erase, pts, size: brushSize }], false)}
                    onRect={(r) => commit([...opsRef.current, { t: "rect", erase: false, ...r }])}
                    onPoint={(p) => void askOutline(p)}
                  />
                </div>
              </>
            ) : pageRow && !pageRow.sceneId && pageRow.taggedHeads === 0 ? (
              <EmptyState icon={Layers} action={<Button icon={Layers} loading={openPage.isPending} onClick={() => openPage.mutate(pageRow.pageId, { onError: fail })}>Open page {pageRow.number} for tagging</Button>}>
                <img src={previewUrl(pageRow.url, 480)} alt={`Page ${pageRow.number}`} className="mx-auto mb-3 max-h-64 rounded-lg bg-stage object-contain" />
                No characters are tagged on this page in Cast. Open it to mark art text or a fixed person.
              </EmptyState>
            ) : (
              <div className="grid h-[62vh] min-h-[420px] place-items-center rounded-2xl border border-dashed border-line text-sm text-mute" role="status">{openPage.isPending ? "Opening the page and bringing in its Cast heads…" : "Loading…"}</div>
            )}
          </div>

          {d && (
            <InstancePanel
              instances={d.instances} selected={selected} onSelect={(i) => void select(i)}
              colourOf={(i) => (i.id === selected ? "var(--mask)" : castVar(colourIndex(i, d.instances.indexOf(i))))}
              labelOf={(i) => instanceLabel(i, castLabel)}
              draft={draft} setDraft={setDraft} cast={castOptions} preview={preview} msg={msg}
              saving={saveInst.isPending} canSave={!!mask} onSave={() => void save()} onDelete={remove}
            />
          )}
        </div>
      )}
      {!d && msg && <p role="status" className={cn("mt-3 text-sm font-medium", msg.ok ? "text-ok" : "text-bad")}>{msg.text}</p>}
    </div>
  );
}
