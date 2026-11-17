"use client";

import { AlertTriangle, CheckCircle2, ScanFace, Upload, Users } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CharacterInspector, CharacterList } from "@/components/cast/CharacterPanel";
import { keys, useAssign, useCastEdits, useConfirmSuggestions, useImportStory, useLatestJob, useSidecar, useStartJob, useStories, useStoryDetail, useSuggest, type Job } from "@/components/cast/data";
import { HeadGrid } from "@/components/cast/HeadGrid";
import { HeadToolbar } from "@/components/cast/HeadToolbar";
import { byPage, colourOf, countAll, inFilter, people, range, targets, type Filter } from "@/components/cast/model";
import { PagePeek } from "@/components/cast/PagePeek";
import { notifyStoryChanged, useStoryId } from "@/components/story-context";
import { Button, Card, EmptyState, Field, PageHeader, ProgressBar, StatusPill, cn, fieldCls } from "@/components/ui";
import { LAYOUT_ANIMATION_LIMIT, notice, panelSlide } from "@/lib/motion";
import { useQueryClient } from "@tanstack/react-query";

// useSearchParams (the story in the URL) needs a Suspense boundary.
export default function CastPage() {
  return <Suspense><Cast /></Suspense>;
}

type Msg = { ok: boolean; text: string } | null;
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable);

function jobMessage(j: Job): string {
  if (j.state === "error") return j.error ?? "The job failed";
  const r = j.result ?? {};
  return j.kind === "detect" ? `Found ${r.heads ?? 0} heads on ${r.pages ?? 0} pages` : `Tuned on ${r.tunedOn ?? 0} tagged heads: ${r.suggested ?? 0} matched, ${r.unassigned ?? 0} left for you`;
}

function Cast() {
  const qc = useQueryClient();
  const stories = useStories();
  const ids = useMemo(() => stories.data?.map((s) => s.id) ?? null, [stories.data]);
  const [storyId, setStoryId] = useStoryId(ids);
  const detail = useStoryDetail(storyId);
  const d = detail.data?.story.id === storyId ? detail.data : undefined;
  const sidecar = useSidecar();
  const job = useLatestJob(storyId);
  const startJob = useStartJob(storyId);
  const assign = useAssign(storyId);
  const confirm = useConfirmSuggestions(storyId);
  const suggest = useSuggest(storyId);
  const edits = useCastEdits(storyId);
  const importStory = useImportStory();

  const [filter, setFilter] = useState<Filter>("todo");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [commentOpen, setCommentOpen] = useState(false);
  const [peek, setPeek] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [lastChange, setLastChange] = useState(0);

  // Model of the story.
  const list = useMemo(() => people(d?.cast ?? []), [d]);
  const tgs = useMemo(() => targets(list), [list]);
  const colour = useMemo(() => colourOf(list), [list]);
  const names = useMemo(() => new Map((d?.cast ?? []).map((c) => [c.id, c.name])), [d]);
  const castName = useCallback((id: string | null) => (id ? names.get(id) ?? "" : ""), [names]);
  const counts = useMemo(() => countAll(d?.heads ?? []), [d]);
  const shown = useMemo(() => (d?.heads ?? []).filter(inFilter(filter)), [d, filter]);
  const groups = useMemo(() => byPage(shown), [shown]);
  const order = useMemo(() => groups.flatMap((g) => g.heads.map((h) => h.id)), [groups]);
  const perCast = useMemo(() => {
    const m = new Map<string, { tagged: number; suggested: number }>();
    for (const h of d?.heads ?? []) {
      if (h.castId) { const x = m.get(h.castId) ?? { tagged: 0, suggested: 0 }; x.tagged++; m.set(h.castId, x); }
      else if (h.suggestedCastId && !h.ignored) { const x = m.get(h.suggestedCastId) ?? { tagged: 0, suggested: 0 }; x.suggested++; m.set(h.suggestedCastId, x); }
    }
    return m;
  }, [d]);
  const countsOf = useCallback((id: string) => perCast.get(id) ?? { tagged: 0, suggested: 0 }, [perCast]);
  const target = tgs.find((t) => t.cast.id === active) ?? null;
  const running = job.data?.state === "running" ? job.data : null;

  // Keep the tag target valid; start with the first one.
  useEffect(() => { if (!tgs.some((t) => t.cast.id === active)) setActive(tgs[0]?.cast.id ?? null); }, [tgs, active]);
  // A new story or filter starts with nothing selected.
  useEffect(() => { setSel(new Set()); setEditing(null); setPeek(null); }, [storyId]);
  useEffect(() => { setSel(new Set()); setCommentOpen(false); }, [filter]);

  // When a background job finishes, refresh everything and say what happened.
  const seen = useRef<string | null>(null);
  useEffect(() => {
    const j = job.data;
    if (!j || j.state === "running") { seen.current = j?.id ?? seen.current; return; }
    if (seen.current !== j.id) return; // finished before this page opened
    seen.current = null;
    void qc.invalidateQueries({ queryKey: keys.story(storyId) });
    void qc.invalidateQueries({ queryKey: keys.stories });
    notifyStoryChanged();
    setMsg({ ok: j.state === "done", text: jobMessage(j) });
  }, [job.data, qc, storyId]);

  const fail = (e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });

  const apply = useCallback((body: { castId?: string | null; ignored?: boolean; note?: string | null }, ok: string) => {
    const ids = [...sel];
    if (!ids.length) return;
    setLastChange(ids.length);
    setSel(new Set());
    setCommentOpen(false);
    assign.mutate({ ids, body }, { onSuccess: () => setMsg({ ok: true, text: ok.replace("{n}", String(ids.length)) }), onError: fail });
  }, [sel, assign]);

  const tagTo = useCallback((castId: string) => apply({ castId }, `Tagged {n} as ${castName(castId)}`), [apply, castName]);
  const onToggle = useCallback((id: string, shift: boolean) => {
    const from = anchor.current; // read now: the updater below runs later, after the anchor has moved
    setSel((s) => {
      const n = new Set(s);
      if (shift && from) { for (const x of range(order, from, id)) n.add(x); }
      else if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
    anchor.current = id;
  }, [order]);

  // Keyboard: 1-9 tag the selection to that character (or pick it), I ignore, U untag, C comment, P show on page, Esc deselect, Cmd/Ctrl+A select all.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target) || peek) return;
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === "a") { if (!d) return; e.preventDefault(); setSel(new Set(order)); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[1-9]$/.test(k)) {
        const t = tgs.find((x) => x.key === Number(k));
        if (!t) return;
        e.preventDefault();
        setActive(t.cast.id);
        if (sel.size) tagTo(t.cast.id);
        return;
      }
      if (!sel.size) return;
      if (k === "i") { e.preventDefault(); apply({ ignored: true, castId: null }, "Ignored {n}"); }
      else if (k === "u") { e.preventDefault(); apply({ castId: null, ignored: false }, "Cleared {n}"); }
      else if (k === "c") { e.preventDefault(); setCommentOpen(true); }
      else if (k === "p" && sel.size === 1) { e.preventDefault(); setPeek([...sel][0]!); }
      else if (k === "escape") { setSel(new Set()); setCommentOpen(false); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [d, order, tgs, sel, tagTo, apply, peek]);

  const runJob = (kind: Job["kind"]) => { setMsg(null); startJob.mutate(kind, { onError: fail }); };
  const peekHead = peek ? d?.heads.find((h) => h.id === peek) : undefined;
  const peekPage = peekHead ? d?.pages.find((p) => p.number === peekHead.page) : undefined;
  const editingPerson = list.find((p) => p.person.id === editing);
  const noStories = stories.data && !stories.data.length;
  const busy = suggest.isPending ? "suggest" : running?.kind === "tune" ? "tune" : confirm.isPending ? "confirm" : running ? "detect" : null;

  return (
    <div>
      <PageHeader
        title="Cast"
        subtitle="Tag a few heads for each character; the rest are matched for you to confirm."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {sidecar.data === false ? <StatusPill status="bad">Masking service off</StatusPill> : sidecar.data ? <StatusPill status="ok">Masking service ready</StatusPill> : null}
            <Button variant="ghost" icon={Upload} onClick={() => setShowImport((v) => !v)} aria-expanded={showImport}>Import story</Button>
            {d?.story.detected && <Button variant="secondary" icon={ScanFace} loading={running?.kind === "detect"} disabled={!!running || sidecar.data === false} onClick={() => runJob("detect")}>Detect again</Button>}
          </div>
        }
      />

      {sidecar.data === false && (
        <p className="-mt-3 mb-5 flex flex-wrap items-center gap-2 text-sm text-mute">
          <AlertTriangle className="size-4 text-warn" aria-hidden />Detection and matching need it. Start it in a terminal:
          <code className="rounded bg-soft px-1.5 py-0.5 font-mono text-xs text-ink">cd sidecar && .venv/bin/uvicorn server:app --port 8765</code>
        </p>
      )}

      <AnimatePresence initial={false}>
        {(showImport || noStories) && <ImportPanel key="import" busy={importStory.isPending} onImport={(form) => importStory.mutate(form, { onSuccess: (s) => { setStoryId(s.id); setShowImport(false); setMsg({ ok: true, text: `Imported ${s.pages} pages` }); }, onError: fail })} onClose={noStories ? undefined : () => setShowImport(false)} />}
      </AnimatePresence>

      {running && (
        <div className="mb-5 grid gap-2" role="status">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <StatusPill status="busy">{running.kind === "detect" ? "Detecting heads" : "Tuning matching"}</StatusPill>
            <span className="tabular-nums text-mute">{running.label}</span>
            <span className="text-xs text-mute">You can keep working; this runs on this computer.</span>
          </div>
          <ProgressBar value={running.total ? (running.done / running.total) * 100 : 0} />
        </div>
      )}

      <AnimatePresence>
        {msg && (
          <motion.p key={msg.text} variants={notice} initial="hidden" animate="show" exit="exit" role="status" className={cn("mb-4 flex items-center gap-2 text-sm font-medium", msg.ok ? "text-ok" : "text-bad")}>
            {msg.ok ? <CheckCircle2 className="size-4 shrink-0" aria-hidden /> : <AlertTriangle className="size-4 shrink-0" aria-hidden />}{msg.text}
          </motion.p>
        )}
      </AnimatePresence>

      {noStories ? null : !d ? (
        <EmptyState icon={Users}>{storyId ? "Loading the story…" : "Pick a story above."}</EmptyState>
      ) : !d.story.detected ? (
        <EmptyState icon={ScanFace} action={<Button icon={ScanFace} loading={!!running} disabled={!!running || sidecar.data === false} onClick={() => runJob("detect")}>Detect heads</Button>}>
          Find every head in the story first. It runs on this computer and costs nothing.
        </EmptyState>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
          <div className="grid gap-4 lg:sticky lg:top-4">
            <CharacterList list={list} targets={tgs} active={active} onPick={setActive} onEdit={setEditing} counts={countsOf} busy={edits.add.isPending}
              onAdd={(name) => edits.add.mutate({ name }, { onSuccess: (c) => setActive(c.id), onError: fail })} />
            <AnimatePresence mode="wait">
              {editingPerson && (
                <CharacterInspector key={editingPerson.person.id} person={editingPerson} counts={countsOf} onClose={() => setEditing(null)}
                  edits={{
                    add: (body) => edits.add.mutateAsync(body).catch((e) => { fail(e); throw e; }),
                    patch: (id, body) => edits.patch.mutate({ id, body }, { onError: fail }),
                    remove: (id) => edits.remove.mutate(id, { onError: fail }),
                  }} />
              )}
            </AnimatePresence>
          </div>

          <div className="min-w-0">
            <HeadToolbar
              filter={filter} setFilter={setFilter} counts={counts} selected={sel.size}
              targetName={target?.label ?? null} targetKey={target?.key ?? null}
              suggestedShown={shown.filter((h) => !h.castId && !h.ignored && h.suggestedCastId).length}
              canMatch={counts.tagged > 0} busy={busy}
              commentOpen={commentOpen} setCommentOpen={setCommentOpen}
              onTag={() => target && tagTo(target.cast.id)}
              onIgnore={() => apply({ ignored: true, castId: null }, "Ignored {n}")}
              onUntag={() => apply({ castId: null, ignored: false }, "Cleared {n}")}
              onComment={(text) => apply({ note: text }, text.trim() ? "Comment saved on {n}" : "Comments removed from {n}")}
              onPeek={() => sel.size === 1 && setPeek([...sel][0]!)}
              onDeselect={() => setSel(new Set())}
              onFind={() => { setMsg(null); suggest.mutate(undefined, { onSuccess: (r) => setMsg({ ok: true, text: `${r.suggested} heads matched, ${r.unassigned} left for you` }), onError: fail }); }}
              onTune={() => runJob("tune")}
              onConfirm={() => { const list = shown.filter((h) => h.suggestedCastId && !h.castId && !h.ignored); setLastChange(list.length); confirm.mutate(list, { onSuccess: (n) => setMsg({ ok: true, text: `Confirmed ${n} suggestions` }), onError: fail }); }}
            />
            {groups.length ? (
              <HeadGrid groups={groups} sel={sel} colour={colour} castName={castName} onToggle={onToggle} animate={lastChange <= LAYOUT_ANIMATION_LIMIT} />
            ) : (
              <EmptyState icon={CheckCircle2}>{filter === "todo" ? "Every head is tagged or ignored. Check the Suggested and Tagged lists, then move on to Scenes." : "Nothing here."}</EmptyState>
            )}
          </div>
        </div>
      )}

      <AnimatePresence>{peekHead && peekPage && <PagePeek page={peekPage} head={peekHead} onClose={() => setPeek(null)} />}</AnimatePresence>
    </div>
  );
}

function ImportPanel({ busy, onImport, onClose }: { busy: boolean; onImport: (form: FormData) => void; onClose?: () => void }) {
  const [name, setName] = useState("");
  const files = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <motion.div variants={panelSlide} initial="hidden" animate="show" exit="exit" className="mb-6">
      <Card>
        <h2 className="mb-1 text-lg">Import a story</h2>
        <p className="mb-4 text-sm text-mute">One PNG per page, in page order. Pages are kept exactly as they are.</p>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
          e.preventDefault();
          const list = files.current?.files;
          if (!list?.length) return setErr("Choose the page PNG files first");
          setErr(null);
          const fd = new FormData();
          fd.set("name", name.trim() || "New story");
          [...list].forEach((f) => fd.append("pages", f));
          onImport(fd);
        }}>
          <Field label="Story name"><input className={cn(fieldCls, "font-normal")} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example Saleh's World Cup Dream" /></Field>
          <Field label="Page images (PNG)"><input ref={files} type="file" accept="image/png" multiple className="min-h-11 max-w-72 py-2 text-sm font-normal" /></Field>
          <Button type="submit" icon={Upload} loading={busy}>Import pages</Button>
          {onClose && <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>}
        </form>
        {err && <p className="mt-2 text-sm font-medium text-bad">{err}</p>}
      </Card>
    </motion.div>
  );
}
