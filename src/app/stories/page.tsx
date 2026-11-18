"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BookOpen, CheckCircle2, LayoutGrid, List, Plus, Search, SlidersHorizontal } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { api } from "@/components/cast/data";
import { Drawer } from "@/components/stories/Drawer";
import { ActivityList, AttentionList, StatsRow, StoryCard, StoryTable, editHref, type Panel, type RowActions } from "@/components/stories/LibraryParts";
import { PageFlipper } from "@/components/stories/PageFlipper";
import { HistoryPanel, NewStoryPanel, OrdersPanel, VersionsPanel } from "@/components/stories/Panels";
import { useActivity, useLibrary, usePreview, useStoryActions, type LibraryRow } from "@/components/stories/data";
import { Button, EmptyState, Field, IconButton, PageHeader, Segmented, cn, fieldCls } from "@/components/ui";
import { notice } from "@/lib/motion";
import type { StoryStatus } from "@/db/schema";
import type { LibrarySort } from "@/stories/library";

type Tab = "all" | StoryStatus;
type StoryOptions = { artStyles: string[]; languages: string[] };
const VIEW_KEY = "sard-library-view";
const PANEL_TITLE: Record<Panel, string> = { history: "History", versions: "Versions", orders: "Orders" };

export default function LibraryPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("all");
  const [search, setSearch] = useState("");
  const [artStyle, setArtStyle] = useState("");
  const [age, setAge] = useState("");
  const [language, setLanguage] = useState("");
  const [sort, setSort] = useState<LibrarySort>("lastEdited");
  const [view, setView] = useState<"grid" | "table">("grid");
  const [panel, setPanel] = useState<{ row: LibraryRow; kind: Panel } | null>(null);
  const [preview, setPreview] = useState<{ row: LibraryRow; version: number | "live" } | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const q = useDeferredValue(search);
  const ageN = age.trim() === "" ? undefined : Number(age);
  const lib = useLibrary({ status: tab === "all" ? undefined : tab, search: q || undefined, artStyle: artStyle || undefined, language: language || undefined, age: Number.isFinite(ageN) ? ageN : undefined, sort });
  const activity = useActivity();
  const options = useQuery({ queryKey: ["settings"], queryFn: () => api<{ settings: { stories: StoryOptions } }>("/api/settings").then((r) => r.settings.stories) });
  const actionsApi = useStoryActions();
  const flip = usePreview(preview?.row.id ?? "", preview?.version ?? "live");

  // The view is remembered on this computer.
  useEffect(() => { try { const v = localStorage.getItem(VIEW_KEY); if (v === "table" || v === "grid") setView(v); } catch { /* storage unavailable */ } }, []);
  const chooseView = (v: "grid" | "table") => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage unavailable */ } };

  const fail = (e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
  const actions: RowActions = useMemo(() => ({
    onPreview: (r) => setPreview({ row: r, version: "live" }),
    onPanel: (r, kind) => setPanel({ row: r, kind }),
    onDuplicate: (r) => actionsApi.duplicate.mutate(r.id, { onSuccess: (s) => setMsg({ ok: true, text: `Duplicated as ${s.name} (a new draft).` }), onError: fail }),
    onArchive: (r) => (r.status === "archived"
      ? actionsApi.unarchive.mutate(r.id, { onSuccess: () => setMsg({ ok: true, text: `${r.name} is back in the Library.` }), onError: fail })
      : actionsApi.archive.mutate(r.id, { onSuccess: () => setMsg({ ok: true, text: `${r.name} archived. It stays in Archived and keeps its orders.` }), onError: fail })),
    onDelete: (r) => actionsApi.remove.mutate(r.id, { onSuccess: () => setMsg({ ok: true, text: `${r.name} deleted.` }), onError: fail }),
  }), [actionsApi.duplicate, actionsApi.unarchive, actionsApi.archive, actionsApi.remove]);

  const stats = lib.data?.stats;
  const rows = lib.data?.stories ?? [];
  const filtered = !!(search || artStyle || age || language);
  const clear = () => { setSearch(""); setArtStyle(""); setAge(""); setLanguage(""); };

  return (
    <div>
      <PageHeader title="Stories" subtitle="Every story in one place: drafts, published versions and the orders made from them."
        actions={<Button icon={Plus} onClick={() => setNewOpen(true)}>New story</Button>} />

      <section aria-label="Overview" className="mb-6 grid gap-4">
        <StatsRow stats={stats} />
        <div className="grid gap-4 lg:grid-cols-2">
          <ActivityList events={activity.data} />
          <AttentionList items={lib.data?.needsAttention} />
        </div>
      </section>

      <section aria-label="Library">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Segmented id="library-status" label="Status" value={tab} onChange={setTab} options={[
            { value: "all", label: `All ${stats?.stories ?? ""}` }, { value: "draft", label: `Drafts ${stats?.drafts ?? ""}` },
            { value: "published", label: `Published ${stats?.published ?? ""}` }, { value: "archived", label: `Archived ${stats?.archived ?? ""}` }]} />
          <div className="ml-auto hidden items-center gap-1 md:flex" role="group" aria-label="View">
            <IconButton icon={LayoutGrid} label="Grid view" active={view === "grid"} onClick={() => chooseView("grid")} />
            <IconButton icon={List} label="Table view" active={view === "table"} onClick={() => chooseView("table")} />
          </div>
        </div>

        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,1fr))]">
          <div className="flex items-end gap-2 sm:contents">
          <Field label="Search" className="min-w-0 flex-1">
            <span className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-mute" aria-hidden />
              <input type="search" className={cn(fieldCls, "w-full pl-9 font-normal")} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Title or tag" />
            </span>
          </Field>
          {/* On a phone the other filters fold away behind one button. */}
          <Button variant="secondary" icon={SlidersHorizontal} className="sm:hidden" aria-expanded={filtersOpen} aria-controls="library-filters" onClick={() => setFiltersOpen((v) => !v)}>
            Filters{[artStyle, age, language].filter(Boolean).length ? ` (${[artStyle, age, language].filter(Boolean).length})` : ""}
          </Button>
          </div>
          <div id="library-filters" className={cn("grid gap-3 sm:contents", !filtersOpen && "hidden")}>
          <Field label="Art style"><select className={cn(fieldCls, "w-full font-normal")} value={artStyle} onChange={(e) => setArtStyle(e.target.value)}><option value="">Any</option>{options.data?.artStyles.map((a) => <option key={a}>{a}</option>)}</select></Field>
          <Field label="Child's age"><input type="number" min={0} max={18} inputMode="numeric" className={cn(fieldCls, "w-full font-normal")} value={age} onChange={(e) => setAge(e.target.value)} placeholder="Any" /></Field>
          <Field label="Language"><select className={cn(fieldCls, "w-full font-normal")} value={language} onChange={(e) => setLanguage(e.target.value)}><option value="">Any</option>{options.data?.languages.map((a) => <option key={a}>{a}</option>)}</select></Field>
          <Field label="Sort by"><select className={cn(fieldCls, "w-full font-normal")} value={sort} onChange={(e) => setSort(e.target.value as LibrarySort)}><option value="lastEdited">Last edited</option><option value="newest">Newest</option><option value="mostOrdered">Most ordered</option></select></Field>
          </div>
        </div>

        <AnimatePresence>
          {msg && (
            <motion.p key={msg.text} variants={notice} initial="hidden" animate="show" exit="exit" role="status" className={cn("mb-3 flex items-center gap-2 text-sm font-medium", msg.ok ? "text-ok" : "text-bad")}>
              {msg.ok ? <CheckCircle2 className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}{msg.text}
            </motion.p>
          )}
        </AnimatePresence>

        {lib.isPending ? (
          <p className="py-10 text-center text-mute">Loading the Library…</p>
        ) : !rows.length ? (
          filtered || tab !== "all"
            ? <EmptyState icon={Search} action={filtered ? <Button variant="secondary" onClick={clear}>Clear the filters</Button> : undefined}>No stories match.</EmptyState>
            : <EmptyState icon={BookOpen} action={<Button icon={Plus} onClick={() => setNewOpen(true)}>New story</Button>}>No stories yet.</EmptyState>
        ) : view === "table" ? (
          <div className="hidden md:block"><StoryTable rows={rows} actions={actions} /></div>
        ) : null}
        {rows.length > 0 && (
          <ul className={cn("grid gap-4 sm:grid-cols-2 xl:grid-cols-3", view === "table" && "md:hidden")}>
            <AnimatePresence initial={false}>{rows.map((r) => <StoryCard key={r.id} r={r} actions={actions} />)}</AnimatePresence>
          </ul>
        )}
      </section>

      <AnimatePresence>
        {panel && (
          <Drawer key={`${panel.row.id}-${panel.kind}`} title={PANEL_TITLE[panel.kind]} subtitle={panel.row.name} onClose={() => setPanel(null)}>
            {panel.kind === "history" && <HistoryPanel storyId={panel.row.id} />}
            {panel.kind === "versions" && (
              <VersionsPanel storyId={panel.row.id} restoring={actionsApi.restore.isPending}
                onPreview={(n) => setPreview({ row: panel.row, version: n })}
                onRestore={(n) => actionsApi.restore.mutate({ id: panel.row.id, version: n }, { onSuccess: (r) => setMsg({ ok: true, text: `Restored v${n} as draft v${r.draftVersion}.${r.autosave ? " The unpublished work before it is kept as an autosave." : ""}` }), onError: fail })} />
            )}
            {panel.kind === "orders" && <OrdersPanel storyId={panel.row.id} />}
          </Drawer>
        )}
        {newOpen && (
          <Drawer key="new" title="New story" onClose={() => setNewOpen(false)}>
            <NewStoryPanel busy={actionsApi.importStory.isPending} onCreate={(fd) => actionsApi.importStory.mutate(fd, { onSuccess: (s) => router.push(editHref(s)), onError: fail })} />
          </Drawer>
        )}
        {preview && <PageFlipper key="flip" preview={flip.data} loading={flip.isPending} title={preview.row.name} onClose={() => setPreview(null)} />}
      </AnimatePresence>
    </div>
  );
}
