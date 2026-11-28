"use client";

import { Brush, Eraser, Hand, Keyboard, MousePointerClick, RotateCcw, Square, Undo2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStoryDetail } from "@/components/cast/data";
import { isPersonZone } from "@/db/enums";
import { people } from "@/components/cast/model";
import { MASK_COLOR, cachedTint, exportMaskPng, forgetMask, isEmpty, replay, type Op, type Pt, type Tool } from "@/components/tag/mask";
import { castColour, castVar } from "@/lib/colors";
import { fadeScale } from "@/lib/motion";
import { gridOf } from "@/stories/schema";
import { IconButton, Kbd, cn } from "../ui";
import { InstancePanel, emptyDraft, instanceLabel, type CastOption, type Draft } from "./InstancePanel";
import { useDeleteInstance, useSaveInstance, useSceneDetail, type InstRow, type Preview } from "./data";

const TagCanvas = dynamic(() => import("@/components/tag/TagCanvas"), { ssr: false, loading: () => <div className="grid h-full place-items-center text-mute">Loading the canvas…</div> });

export const TOOLS: { id: Tool; label: string; icon: typeof Brush; key: string }[] = [
  { id: "ai", label: "Click a head", icon: MousePointerClick, key: "A" },
  { id: "rect", label: "Draw a zone", icon: Square, key: "R" },
  { id: "brush", label: "Brush", icon: Brush, key: "B" },
  { id: "eraser", label: "Eraser", icon: Eraser, key: "E" },
  { id: "pan", label: "Move", icon: Hand, key: "H" },
];
const KEYS: [string, string][] = [["A R B E H", "Tools"], ["[ ]", "Brush size"], ["Space", "Hold to pan"], ["F", "Fit to window"], ["⌘Z", "Undo"], ["⌘S", "Save zone"], ["N", "New zone"], ["PgUp PgDn", "Previous / next page"]];
export type Msg = { ok: boolean; text: string } | null;
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable);

/** The 10 by 10 cells the painted mask covers, "C3:E5", or null when nothing is painted. */
function maskGrid(mask: HTMLCanvasElement): string | null {
  const d = (mask.getContext("2d") as CanvasRenderingContext2D).getImageData(0, 0, mask.width, mask.height).data;
  let x0 = mask.width, y0 = mask.height, x1 = -1, y1 = -1;
  for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) {
    if ((d[(y * mask.width + x) * 4 + 3] as number) > 127) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : gridOf({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, mask.width, mask.height);
}

type Props = {
  storyId: string | null;
  sceneId: string;
  msg: Msg;
  setMsg: (m: Msg) => void;
  /** Show the 10 by 10 grid (A-J, 1-10) over the page. */
  grid?: boolean;
  /** The page is a spread: draw the fold, where the binding hides anything in it. */
  fold?: boolean;
  /** Zones also record their character, an anchor note and the visible features (the Create Story wizard). */
  zoneFields?: boolean;
  defaultTool?: Tool;
  /** PageUp / PageDown move to another page. */
  onStep?: (dir: 1 | -1) => void;
  /** Above the tools, on the left (page title and navigation). */
  header?: ReactNode;
  /** Above the zone list, on the right (characters). */
  panelTop?: ReactNode;
  canvasClassName?: string;
};

/** One page's zones: the canvas with its tools, and the panel listing and editing the zones. */
export function SceneEditor({ storyId, sceneId, msg, setMsg, grid, fold, zoneFields, defaultTool = "ai", onStep, header, panelTop, canvasClassName }: Props) {
  const detail = useSceneDetail(sceneId);
  const d = detail.data?.scene.id === sceneId ? detail.data : undefined;
  const story = useStoryDetail(storyId);
  const saveInst = useSaveInstance(storyId);
  const delInst = useDeleteInstance(storyId);
  const linked = !!d?.scene.storyPageId;
  const fail = (e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });

  // Characters a story page can use, and one colour per person shared with Cast.
  const persons = useMemo(() => people(story.data?.cast ?? []), [story.data]);
  const castOptions: CastOption[] | null = useMemo(() => (linked ? persons.flatMap((p): CastOption[] => (p.ages.length
    ? p.ages.map((a) => ({ id: a.id, label: a.name, tag: p.person.tag, stage: a.ageStage ?? "child" }))
    : [{ id: p.person.id, label: `${p.person.name}${p.person.role ? ` (${p.person.role})` : ""}`, tag: p.person.tag, stage: null }])) : null), [linked, persons]);
  const castLabel = useCallback((tag: string, stage: string) => castOptions?.find((o) => o.tag === tag && (o.stage === null || o.stage === stage))?.label ?? null, [castOptions]);
  const colourIndex = useCallback((i: InstRow, n: number) => { const k = isPersonZone(i.kind) ? persons.findIndex((p) => p.person.tag === i.slotKey) : -1; return k >= 0 ? k : persons.length + n; }, [persons]);

  const [selected, setSelected] = useState<string | "new">("new");
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [tool, setTool] = useState<Tool>(defaultTool);
  const [brushSize, setBrushSize] = useState(40);
  const [growPct, setGrowPct] = useState(12);
  const [mask, setMask] = useState<HTMLCanvasElement | null>(null);
  const [maskVersion, setMaskVersion] = useState(0);
  const [ops, setOps] = useState<Op[]>([]);
  const [otherMasks, setOtherMasks] = useState<{ id: string; canvas: HTMLCanvasElement }[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [cells, setCells] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const opsRef = useRef<Op[]>([]);
  opsRef.current = ops;

  // One mask canvas per scene; a new scene starts a fresh zone.
  useEffect(() => {
    if (!d) return setMask(null);
    const c = document.createElement("canvas");
    c.width = d.scene.width;
    c.height = d.scene.height;
    setMask(c);
    setOps([]);
    setSelected("new");
    setPreview(null);
    setCells(null);
    setBrushSize(Math.round(Math.max(d.scene.width, d.scene.height) * 0.02));
  }, [d?.scene.id]);
  const firstTag = persons.find((p) => p.person.role === "main")?.person.tag ?? persons[0]?.person.tag ?? "hero";
  useEffect(() => { setDraft(emptyDraft(firstTag)); }, [sceneId, firstTag]);

  // The other zones show tinted underneath, from the cache.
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
    if (mask && grid) setCells(maskGrid(mask));
  }, [mask, grid]);

  const select = useCallback(async (inst: InstRow | "new") => {
    setMsg(null);
    if (inst === "new") {
      setSelected("new");
      setDraft(emptyDraft(firstTag));
      setPreview(null);
      commit([]);
      return;
    }
    setSelected(inst.id);
    setDraft({ id: inst.id, kind: inst.kind, slotKey: inst.slotKey, ageStage: inst.ageStage, view: inst.view, originalWords: inst.originalWords ?? "", newWordsTemplate: inst.newWordsTemplate ?? "", castId: inst.castId ?? null, anchor: inst.anchor ?? "", visibleFeatures: inst.visibleFeatures ?? undefined });
    setPreview(inst.preview);
    commit(inst.maskUrl ? [{ t: "bitmap", canvas: await cachedTint(inst.maskUrl, MASK_COLOR) }] : []);
  }, [commit, firstTag, setMsg]);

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
    if (isEmpty(mask)) return setMsg({ ok: false, text: "The zone is empty. Draw it, click a head or paint the area first." });
    setMsg(null);
    const meta: Record<string, unknown> = { id: draft.id, kind: draft.kind, slotKey: draft.slotKey, ageStage: draft.ageStage, view: draft.view, originalWords: draft.originalWords, newWordsTemplate: draft.newWordsTemplate };
    if (zoneFields || draft.castId) Object.assign(meta, { castId: isPersonZone(draft.kind) ? draft.castId ?? null : null });
    if (zoneFields) Object.assign(meta, { anchor: draft.anchor ?? "", visibleFeatures: draft.kind === "character" ? draft.visibleFeatures ?? { face: true, hair: true, neck: true, ears: true } : null });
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

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (opsRef.current.length) commit(opsRef.current.slice(0, -1)); return; }
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); void saveRef.current(); return; }
      if (mod || e.altKey) return;
      if (e.key === "PageDown" && onStep) { e.preventDefault(); onStep(1); return; }
      if (e.key === "PageUp" && onStep) { e.preventDefault(); onStep(-1); return; }
      if (e.key.toLowerCase() === "n") { void select("new"); return; }
      const t = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (t) setTool(t.id);
      if (e.key === "[") setBrushSize((s) => Math.max(4, Math.round(s * 0.85)));
      if (e.key === "]") setBrushSize((s) => Math.round(s * 1.18));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commit, onStep, select]);

  return (
    <div className="grid min-h-0 flex-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex min-h-0 min-w-0 flex-col">
        {header && <div className="mb-2 flex flex-wrap items-center gap-2">{header}</div>}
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
              <IconButton icon={RotateCcw} label="Clear the zone" disabled={!ops.length} onClick={() => commit([])} />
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
              {grid && cells && <span className="px-2 font-mono text-sm text-mute" aria-live="polite">{cells.replace(":", "–")}</span>}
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
            <div className={cn("h-[62vh] min-h-[420px] xl:h-[calc(100dvh-17rem)]", canvasClassName)}>
              <TagCanvas
                sceneUrl={d.scene.url ?? ""} grid={grid} fold={fold}
                width={d.scene.width} height={d.scene.height} tool={tool} brushSize={brushSize}
                maskCanvas={mask} maskVersion={maskVersion} others={otherMasks} cropBox={preview?.box ?? null} busy={busy}
                onStroke={(pts, erase) => commit([...opsRef.current, { t: "stroke", erase, pts, size: brushSize }], false)}
                onRect={(r) => commit([...opsRef.current, { t: "rect", erase: false, ...r }])}
                onPoint={(p) => void askOutline(p)}
              />
            </div>
          </>
        ) : (
          <div className={cn("grid h-[62vh] min-h-[420px] place-items-center rounded-2xl border border-dashed border-line text-sm text-mute", canvasClassName)} role="status">Loading the page…</div>
        )}
      </div>

      <div className="grid gap-4">
        {panelTop}
        {d && (
          <InstancePanel
            instances={d.instances} selected={selected} onSelect={(i) => void select(i)}
            colourOf={(i) => (i.id === selected ? "var(--mask)" : castVar(colourIndex(i, d.instances.indexOf(i))))}
            labelOf={(i) => instanceLabel(i, castLabel)}
            draft={draft} setDraft={setDraft} cast={castOptions} preview={preview} msg={msg}
            saving={saveInst.isPending} canSave={!!mask} onSave={() => void save()} onDelete={remove}
            zoneFields={zoneFields} cells={cells}
          />
        )}
      </div>
    </div>
  );
}
