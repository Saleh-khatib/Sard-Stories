"use client";

import { ChevronLeft, ChevronRight, ImagePlus, Layers, Users } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStories } from "@/components/cast/data";
import { Filmstrip, type Pick } from "@/components/scenes/Filmstrip";
import { SceneEditor, type Msg } from "@/components/scenes/SceneEditor";
import { pageStatus, previewUrl, useAddScene, useImportCast, useOpenPage, useOtherScenes, useStoryPages, type Skipped } from "@/components/scenes/data";
import { useStoryId } from "@/components/story-context";
import { Button, EmptyState, IconButton, PageHeader, Segmented, cn } from "@/components/ui";

type Show = "characters" | "all" | "other";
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
  const openPage = useOpenPage(storyId);
  const importCast = useImportCast(storyId);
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
  const upload = useRef<HTMLInputElement>(null);
  const fail = (e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });

  // A page with tagged characters opens as a scene on its own, with its Cast heads brought in.
  const tried = useRef(new Set<string>());
  useEffect(() => {
    if (!pageRow || pageRow.sceneId || pageRow.taggedHeads === 0 || tried.current.has(pageRow.pageId)) return;
    tried.current.add(pageRow.pageId);
    openPage.mutate(pageRow.pageId, { onSuccess: (r) => setMsg({ ok: true, text: `Opened page ${pageRow.number}: ${r.added} ${r.added === 1 ? "head" : "heads"} brought in from Cast.${skippedText(r.skipped)}` }), onError: fail });
  }, [pageRow, openPage]);

  const linked = !!pageRow?.sceneId;
  // Previous and next page within the strip.
  const step = useCallback((dir: 1 | -1) => {
    if (!stripPages?.length || !pick || !("page" in pick)) return;
    const i = stripPages.findIndex((p) => p.number === pick.page);
    const next = stripPages[Math.min(stripPages.length - 1, Math.max(0, i + dir))];
    if (next) setPick({ page: next.number });
  }, [stripPages, pick, setPick]);

  const otherName = pick && "scene" in pick ? others.data?.find((o) => o.id === pick.scene)?.name ?? "" : "";
  const title = pageRow ? `Page ${pageRow.number}` : otherName;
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
        <div className="mt-4">
          {sceneId ? (
            <SceneEditor key={sceneId} storyId={storyId} sceneId={sceneId} msg={msg} setMsg={setMsg} onStep={"page" in pick ? step : undefined}
              header={
                <>
                  {"page" in pick ? (
                    <div className="flex items-center gap-1">
                      <IconButton icon={ChevronLeft} label="Previous page" shortcut="PageUp" onClick={() => step(-1)} />
                      <h2 className="min-w-20 text-center text-lg tabular-nums">{title}</h2>
                      <IconButton icon={ChevronRight} label="Next page" shortcut="PageDown" onClick={() => step(1)} />
                    </div>
                  ) : <h2 className="text-lg">{title}</h2>}
                  {linked && (
                    <Button size="sm" variant="ghost" icon={Users} loading={importCast.isPending} onClick={() => importCast.mutate(sceneId, { onSuccess: (r) => setMsg({ ok: true, text: `${r.added} ${r.added === 1 ? "head" : "heads"} brought in from Cast.${skippedText(r.skipped)}` }), onError: fail })}>
                      Bring in Cast heads
                    </Button>
                  )}
                </>
              } />
          ) : pageRow && pageRow.taggedHeads === 0 ? (
            <EmptyState icon={Layers} action={<Button icon={Layers} loading={openPage.isPending} onClick={() => openPage.mutate(pageRow.pageId, { onError: fail })}>Open page {pageRow.number} for tagging</Button>}>
              <img src={previewUrl(pageRow.url, 480)} alt={`Page ${pageRow.number}`} className="mx-auto mb-3 max-h-64 rounded-lg bg-stage object-contain" />
              No characters are tagged on this page in Cast. Open it to mark art text or a fixed person.
            </EmptyState>
          ) : (
            <div className="grid h-[62vh] min-h-[420px] place-items-center rounded-2xl border border-dashed border-line text-sm text-mute" role="status">{openPage.isPending ? "Opening the page and bringing in its Cast heads…" : "Loading…"}</div>
          )}
        </div>
      )}
      {!sceneId && msg && <p role="status" className={cn("mt-3 text-sm font-medium", msg.ok ? "text-ok" : "text-bad")}>{msg.text}</p>}
    </div>
  );
}
