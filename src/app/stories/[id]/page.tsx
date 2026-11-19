"use client";

import { AlertTriangle, Archive, ArchiveRestore, ArrowLeft, BookOpen, CheckCircle2, Copy, Pencil, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { use, useEffect, useState } from "react";
import { CompareView, OverviewTab, PagesTab, defaultPair } from "@/components/stories/Detail";
import { continueText, StatusBadge, versionText } from "@/components/stories/LibraryParts";
import { PageFlipper } from "@/components/stories/PageFlipper";
import { HistoryPanel, OrdersPanel, VersionsPanel } from "@/components/stories/Panels";
import { useCheck, usePreview, useStoryActions, useStoryOrders, useVersions } from "@/components/stories/data";
import { useDraft } from "@/components/wizard/data";
import { Button, Card, EmptyState, Segmented, cn } from "@/components/ui";
import { notice, tween } from "@/lib/motion";

const TABS = ["overview", "pages", "history", "versions", "orders"] as const;
type Tab = (typeof TABS)[number];
type Ref = number | "working";

/**
 * One story: its overview, pages and mapping, history, versions (with compare and restore) and orders.
 * The tab is in the URL (?tab=), so links and Back land on the same view.
 */
export default function StoryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const sp = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(sp.get("tab") ?? "") ? (sp.get("tab") as Tab) : "overview";
  const setTab = (t: Tab) => router.replace(t === "overview" ? `/stories/${id}` : `/stories/${id}?tab=${t}`, { scroll: false });

  const draft = useDraft(id);
  const check = useCheck(id);
  const versions = useVersions(id);
  const orders = useStoryOrders(id);
  const act = useStoryActions();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [armDelete, setArmDelete] = useState(false);
  const [preview, setPreview] = useState<number | "live" | null>(null);
  const flip = usePreview(preview == null ? "" : id, preview ?? "live");
  const [pair, setPair] = useState<[Ref, Ref] | null>(null);

  const s = draft.data?.story;
  // Compare starts on the live version against the draft, or the two newest versions.
  useEffect(() => {
    if (!pair && versions.data && s) setPair(defaultPair(versions.data, s.draftVersion));
  }, [pair, versions.data, s]);

  const fail = (e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });

  if (draft.isError) {
    return <EmptyState icon={AlertTriangle} action={<Link href="/stories" className="font-medium underline underline-offset-4">Back to Stories</Link>}>{(draft.error as Error).message}</EmptyState>;
  }
  if (!s || !draft.data) return <p className="py-20 text-center text-mute" role="status">Loading the story…</p>;

  const archived = s.status === "archived";
  const inDraft = s.status === "draft" || s.draftVersion != null;
  const orderCount = orders.data?.length;
  const canDelete = s.currentVersion == null && orderCount === 0;
  const counts: Record<Tab, string> = {
    overview: "Overview", pages: `Pages ${draft.data.pages.length}`, history: "History",
    versions: `Versions ${versions.data?.length ?? ""}`, orders: `Orders ${orderCount ?? ""}`,
  };

  const duplicate = () => act.duplicate.mutate(id, { onSuccess: (r) => router.push(`/stories/${r.id}`), onError: fail });
  const toggleArchive = () => (archived
    ? act.unarchive.mutate(id, { onSuccess: () => setMsg({ ok: true, text: `${s.name} is back in the Library.` }), onError: fail })
    : act.archive.mutate(id, { onSuccess: () => setMsg({ ok: true, text: `${s.name} archived. It keeps its versions and orders; unarchive it to edit or publish again.` }), onError: fail }));
  const remove = () => act.remove.mutate(id, { onSuccess: () => router.replace("/stories"), onError: (e) => { setArmDelete(false); fail(e); } });
  const restore = (n: number) => act.restore.mutate({ id, version: n }, {
    onSuccess: (r) => { setPair([n, "working"]); setMsg({ ok: true, text: `Restored v${n} as draft v${r.draftVersion}. v${s.currentVersion} stays live until you publish.${r.autosave ? " The unpublished work before it is kept as an autosave." : ""}` }); },
    onError: fail,
  });

  return (
    <div>
      <Link href="/stories" className="-ml-2 mb-3 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-mute hover:bg-soft hover:text-ink md:pointer-fine:min-h-9">
        <ArrowLeft className="size-4" aria-hidden />Stories
      </Link>

      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl md:text-4xl">{s.name}</h1>
            <StatusBadge r={s} />
          </div>
          <p className="mt-1 text-mute"><span className="font-mono text-sm text-ink">{versionText(s)}</span>{s.draftVersion != null && s.draftStep ? ` · stopped at the ${s.draftStep.replace(/-/g, " ")} step` : ""}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" icon={BookOpen} disabled={!draft.data.pages.length} onClick={() => setPreview("live")}>Preview</Button>
          <Button variant="secondary" icon={Copy} loading={act.duplicate.isPending} onClick={duplicate}>Duplicate</Button>
          <Button variant={archived ? "primary" : "secondary"} icon={archived ? ArchiveRestore : Archive} loading={act.archive.isPending || act.unarchive.isPending} onClick={toggleArchive}>
            {archived ? "Unarchive" : "Archive"}
          </Button>
          {/* Only a draft that was never published and has no orders can be deleted; anything else is archived. */}
          {canDelete && (armDelete ? (
            <span className="flex flex-wrap items-center gap-2 rounded-xl bg-bad/10 px-3 py-1.5 text-sm" role="alert">
              Delete {s.name} and its pages for good?
              <Button size="sm" variant="danger" loading={act.remove.isPending} onClick={remove}>Delete</Button>
              <Button size="sm" variant="ghost" onClick={() => setArmDelete(false)}>Keep</Button>
            </span>
          ) : <Button variant="danger" icon={Trash2} onClick={() => setArmDelete(true)}>Delete</Button>)}
          {!archived && (
            <Link href={`/stories/${id}/edit`} className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand px-5 text-sm font-medium text-on-brand hover:bg-brand-hover md:pointer-fine:h-10">
              <Pencil className="size-4" aria-hidden />{inDraft && s.draftStep ? continueText(s) : inDraft ? "Edit the draft" : `Edit (starts v${(s.currentVersion ?? 0) + 1})`}
            </Link>
          )}
        </div>
      </header>

      <AnimatePresence>
        {msg && (
          <motion.p key={msg.text} variants={notice} initial="hidden" animate="show" exit="exit" role="status" className={cn("mb-3 flex items-center gap-2 text-sm font-medium", msg.ok ? "text-ok" : "text-bad")}>
            {msg.ok ? <CheckCircle2 className="size-4 shrink-0" aria-hidden /> : <AlertTriangle className="size-4 shrink-0" aria-hidden />}{msg.text}
          </motion.p>
        )}
      </AnimatePresence>

      <Segmented id="story-tabs" semantics="tabs" label="Story sections" value={tab} onChange={setTab} className="mb-5" options={TABS.map((t) => ({ value: t, label: counts[t] }))} />

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} role="tabpanel" aria-label={counts[tab]} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={tween("fast")}>
          {tab === "overview" && <OverviewTab draft={draft.data} check={check.data} versions={versions.data?.length} orders={orderCount} onPreview={() => setPreview("live")} onPages={() => setTab("pages")} />}
          {tab === "pages" && <PagesTab draft={draft.data} check={check.data} editable={!archived} />}
          {tab === "history" && <Card className="!p-5"><HistoryPanel storyId={id} /></Card>}
          {tab === "versions" && (
            <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
              <Card className="!p-4">
                <h2 className="text-lg">Versions</h2>
                <p className="mb-1 text-sm text-mute">Each one is frozen with its own copy of every page. Restoring loads it as a new draft.</p>
                <VersionsPanel storyId={id} restoring={act.restore.isPending} onPreview={(n) => setPreview(n)} onRestore={restore} onCompare={(a, b) => setPair([a, b])} />
              </Card>
              <Card className="!p-4">
                <h2 className="mb-3 text-lg">Compare</h2>
                <CompareView storyId={id} versions={versions.data ?? []} draftVersion={s.draftVersion} pair={pair} setPair={setPair} />
              </Card>
            </div>
          )}
          {tab === "orders" && <Card className="!p-5"><OrdersPanel storyId={id} /></Card>}
        </motion.div>
      </AnimatePresence>

      <AnimatePresence>
        {preview != null && <PageFlipper key="flip" preview={flip.data} loading={flip.isPending} title={preview === "live" ? s.name : `${s.name} · v${preview}`} onClose={() => setPreview(null)} />}
      </AnimatePresence>
    </div>
  );
}
