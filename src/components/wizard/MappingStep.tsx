"use client";

import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, Minus, Plus, ScanFace } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCastEdits } from "../cast/data";
import { SceneEditor, type Msg } from "../scenes/SceneEditor";
import { previewUrl, useOpenPage, useStoryPages } from "../scenes/data";
import { libKeys, useCheck } from "../stories/data";
import { storyHref, useOnStoryChanged } from "../story-context";
import { Button, Card, Check, EmptyState, Field, IconButton, cn, fieldCls } from "../ui";
import { draftKey } from "./data";
import type { StepProps } from "./Wizard";

/**
 * The face mapping workspace: every page on the left (ticked when mapped), the page with its 10 by 10 grid in the
 * middle, and on the right the characters and the zones of this page. A zone is drawn by dragging (or from a click
 * on a head, or painted), then given its character, an anchor note and the features that show.
 */
export function MappingStep({ step, draft, actions, advance, setError }: StepProps) {
  const qc = useQueryClient();
  const storyId = draft?.story.id ?? null;
  const check = useCheck(storyId ?? "");
  const pages = useStoryPages(storyId);
  const openPage = useOpenPage(storyId);
  const [pageId, setPageId] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  // ?page= opens a given page (from the Story Detail page); otherwise the first page still to map.
  const wanted = useSearchParams().get("page");

  // Zones saved in the editor change what is mapped: refresh the ticks and the draft.
  useOnStoryChanged(useCallback(() => {
    if (!storyId) return;
    void qc.invalidateQueries({ queryKey: libKeys.check(storyId) });
    void qc.invalidateQueries({ queryKey: draftKey(storyId) });
  }, [qc, storyId]));

  const mapping = useMemo(() => new Map((check.data?.pages ?? []).map((p) => [p.pageId, p])), [check.data]);
  const list = draft?.pages ?? [];
  useEffect(() => {
    if (pageId || !list.length || !check.data) return;
    setPageId((list.find((p) => p.id === wanted) ?? list.find((p) => !mapping.get(p.id)?.mapped) ?? list[0]!).id);
  }, [pageId, list, check.data, mapping, wanted]);

  const current = list.find((p) => p.id === pageId) ?? null;
  const row = pages.data?.find((p) => p.pageId === pageId) ?? null;
  // A page opens as a scene the first time it is mapped (its Cast heads come along).
  const opening = useRef(new Set<string>());
  useEffect(() => {
    if (!current || !row || row.sceneId || current.noCharacters || opening.current.has(current.id)) return;
    opening.current.add(current.id);
    openPage.mutate(current.id, { onSuccess: (r) => r.added && setMsg({ ok: true, text: `${r.added} ${r.added === 1 ? "head" : "heads"} brought in from Cast.` }), onError: (e) => setError(e instanceof Error ? e.message : String(e)) });
  }, [current, row, openPage, setError]);

  const move = useCallback((dir: 1 | -1) => {
    const i = list.findIndex((p) => p.id === pageId);
    const next = list[Math.min(list.length - 1, Math.max(0, i + dir))];
    if (next) { setPageId(next.id); setMsg(null); }
  }, [list, pageId]);

  const mapped = check.data?.pages.filter((p) => p.mapped).length ?? 0;
  if (!draft) return null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{step.title}</h1>
          {step.subtitle && <p className="text-sm text-mute">{step.subtitle}</p>}
        </div>
        <p className="ml-auto text-sm tabular-nums" aria-live="polite">{check.data ? `${mapped} of ${check.data.pages.length} pages mapped` : ""}</p>
        <Link href={storyHref("/cast", draft.story.id)} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-sm font-medium hover:bg-soft md:pointer-fine:min-h-10"><ScanFace className="size-4" aria-hidden />Find heads automatically</Link>
        <Button icon={ArrowRight} onClick={() => void advance()}>Continue</Button>
      </div>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[10rem_minmax(0,1fr)]">
        <nav aria-label="Pages" className="flex gap-2 overflow-x-auto border-b border-line p-2 lg:block lg:space-y-2 lg:overflow-y-auto lg:border-b-0 lg:border-r">
          {list.map((p) => {
            const m = mapping.get(p.id);
            const on = p.id === pageId;
            return (
              <button key={p.id} type="button" onClick={() => { setPageId(p.id); setMsg(null); }} aria-current={on ? "page" : undefined}
                aria-label={`Page ${p.number}${p.noCharacters ? ", no characters" : m?.mapped ? ", mapped" : ", not mapped yet"}`}
                className={cn("block w-20 shrink-0 rounded-xl p-1 text-left lg:w-full", on ? "bg-soft outline-2 outline-brand" : "hover:bg-soft/60")}>
                <span className="relative block overflow-hidden rounded-lg bg-stage">
                  <img src={previewUrl(p.url, 200)} alt="" loading="lazy" className="aspect-square w-full object-contain" />
                  <span className={cn("absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-surface", p.noCharacters ? "text-mute" : m?.mapped ? "text-ok" : "text-warn")} aria-hidden>
                    {p.noCharacters ? <Minus className="size-3.5" /> : m?.mapped ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-3.5" />}
                  </span>
                </span>
                <span className="mt-1 block text-center text-xs font-medium tabular-nums">p{p.number}</span>
              </button>
            );
          })}
        </nav>

        <div className="min-h-0 overflow-y-auto p-4">
          {!current ? null : current.noCharacters ? (
            <EmptyState icon={Minus} action={<Button variant="secondary" onClick={() => actions.noCharacters.mutate({ pageId: current.id, value: false })}>It has characters after all</Button>}>
              Page {current.number} is marked as having no one to swap, so it needs no zones.
            </EmptyState>
          ) : row?.sceneId ? (
            <SceneEditor key={row.sceneId} storyId={storyId} sceneId={row.sceneId} msg={msg} setMsg={setMsg} grid fold={current.layout !== "single"} zoneFields defaultTool="rect" onStep={move}
              canvasClassName="xl:h-[calc(100dvh-15rem)]"
              header={
                <>
                  <IconButton icon={ChevronLeft} label="Previous page" shortcut="PageUp" onClick={() => move(-1)} />
                  <h2 className="min-w-20 text-center text-lg tabular-nums">Page {current.number}{current.layout === "spread" && <span className="ml-2 text-sm font-normal text-mute">spread · fold dashed</span>}{current.layout === "cover" && <span className="ml-2 text-sm font-normal text-mute">cover · middle dashed</span>}</h2>
                  <IconButton icon={ChevronRight} label="Next page" shortcut="PageDown" onClick={() => move(1)} />
                  {mapping.get(current.id)?.reason && <span className="text-sm text-warn">{mapping.get(current.id)!.reason}</span>}
                  <span className="ml-auto"><Check label="No one to swap on this page" checked={false} onChange={() => actions.noCharacters.mutate({ pageId: current.id, value: true })} /></span>
                </>
              }
              panelTop={<Characters draft={draft} storyId={storyId!} />}
            />
          ) : (
            <p className="py-20 text-center text-mute" role="status">Opening page {current.number}…</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** The story's characters: the main one is the child each order is for; secondary ones can be personalised too. */
function Characters({ draft, storyId }: { draft: NonNullable<StepProps["draft"]>; storyId: string }) {
  const edits = useCastEdits(storyId);
  const [name, setName] = useState("");
  const [role, setRole] = useState<"main" | "secondary">(draft.characters.some((c) => c.role === "main") ? "secondary" : "main");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setRole(draft.characters.some((c) => c.role === "main") ? "secondary" : "main"), [draft.characters]);
  return (
    <Card className="grid gap-3 !p-4">
      <h2 className="text-lg">Characters</h2>
      {!draft.characters.length && <p className="text-sm text-mute">Add the main character first: the child each order is made for.</p>}
      <ul className="grid divide-y divide-line">
        {draft.characters.map((c) => (
          <li key={c.id} className="flex items-center gap-2 py-1.5">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.name} <span className="font-mono text-xs font-normal text-mute">{`{${c.tag}}`}</span></span>
            <select aria-label={`Role of ${c.name}`} className={cn(fieldCls, "w-32 font-normal")} value={c.role ?? "secondary"} onChange={(e) => edits.patch.mutate({ id: c.id, body: { role: e.target.value as "main" | "secondary" } }, { onError: (x) => setErr(String((x as Error).message)) })}>
              <option value="main">Main</option>
              <option value="secondary">Secondary</option>
            </select>
          </li>
        ))}
      </ul>
      <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; setErr(null); edits.add.mutate({ name: name.trim(), role }, { onSuccess: () => setName(""), onError: (x) => setErr(String((x as Error).message)) }); }}>
        <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-end gap-2">
          <Field label="New character"><input className={cn(fieldCls, "min-w-0 font-normal")} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example Dad" /></Field>
          <Field label="Role"><select className={cn(fieldCls, "font-normal")} value={role} onChange={(e) => setRole(e.target.value as "main" | "secondary")}><option value="main">Main</option><option value="secondary">Secondary</option></select></Field>
        </div>
        <Button type="submit" variant="secondary" size="sm" icon={Plus} loading={edits.add.isPending} disabled={!name.trim()} className="justify-self-start">Add character</Button>
        {err && <p role="alert" className="text-sm text-bad">{err}</p>}
      </form>
    </Card>
  );
}
