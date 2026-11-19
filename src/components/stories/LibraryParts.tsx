"use client";

import { AlertTriangle, Archive, ArchiveRestore, BookOpen, Copy, FileClock, History, Layers, MoreHorizontal, Pencil, ShoppingBag, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { fadeScale, listItem } from "@/lib/motion";
import { previewUrl } from "../scenes/data";
import { progress, stepOrFirst } from "@/wizard/engine";
import { STORY_STEPS } from "@/wizard/story-steps";
import { Button, Card, IconButton, StatusPill, cn } from "../ui";
import { ago, type Attention, type LibraryRow, type Stats, type StoryEvent } from "./data";

export type Panel = "history" | "versions" | "orders";
export type RowActions = {
  onPreview: (r: LibraryRow) => void;
  onPanel: (r: LibraryRow, p: Panel) => void;
  onDuplicate: (r: LibraryRow) => void;
  onArchive: (r: LibraryRow) => void;
  onDelete: (r: LibraryRow) => void;
};

/** Editing opens the Create Story wizard where the story was left; the title opens the Story Detail page. */
export const editHref = (r: { id: string }) => `/stories/${r.id}/edit`;
export const detailHref = (r: { id: string }, tab?: "pages" | "history" | "versions" | "orders") => `/stories/${r.id}${tab ? `?tab=${tab}` : ""}`;

/** "Continue — Step 3 of 11" for a story whose draft is in progress. */
export function continueText(r: Pick<LibraryRow, "draftStep">): string {
  return r.draftStep ? `Continue — ${progress(STORY_STEPS, {}, stepOrFirst(STORY_STEPS, {}, r.draftStep).id).text}` : "Continue";
}

export function StatusBadge({ r }: { r: Pick<LibraryRow, "status" | "currentVersion" | "draftVersion"> }) {
  if (r.status === "archived") return <StatusPill status="info">Archived</StatusPill>;
  if (r.status === "draft") return <StatusPill status="warn">Draft</StatusPill>;
  return <StatusPill status="ok">Published</StatusPill>;
}

/** v2 live, and a note when a draft of the next version is in progress. */
export function versionText(r: Pick<LibraryRow, "currentVersion" | "draftVersion">): string {
  if (r.currentVersion == null) return `Draft v${r.draftVersion ?? 1}`;
  return r.draftVersion ? `v${r.currentVersion} live · draft v${r.draftVersion}` : `v${r.currentVersion}`;
}

export function StatsRow({ stats }: { stats: Stats | undefined }) {
  const items: [string, number | undefined][] = [["Stories", stats?.stories], ["Drafts", stats?.drafts], ["Published", stats?.published], ["Archived", stats?.archived], ["Orders", stats?.orders]];
  return (
    <Card className="!p-0">
      <dl className="grid grid-cols-2 divide-line sm:grid-cols-5 sm:divide-x">
        {items.map(([k, v]) => (
          <div key={k} className="px-5 py-4">
            <dt className="text-xs font-medium text-mute">{k}</dt>
            <dd className="mt-0.5 text-2xl font-medium tabular-nums">{v ?? "–"}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export function ActivityList({ events }: { events: StoryEvent[] | undefined }) {
  return (
    <Card className="!p-4">
      <h2 className="mb-2 text-lg">Recent activity</h2>
      {!events?.length ? <p className="py-2 text-sm text-mute">Nothing yet.</p> : (
        <ol className="divide-y divide-line">
          {events.map((e) => (
            <li key={e.id} className="flex items-baseline gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1"><span className="font-medium">{e.storyName}</span> <span className="text-mute">— {e.summary}</span></span>
              <time dateTime={e.at} className="shrink-0 text-xs text-mute">{ago(e.at)}</time>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export function AttentionList({ items }: { items: Attention[] | undefined }) {
  return (
    <Card className="!p-4">
      <h2 className="mb-2 text-lg">Needs attention</h2>
      {!items?.length ? <p className="py-2 text-sm text-mute">All clear.</p> : (
        <ul className="divide-y divide-line">
          {items.map((a) => (
            <li key={`${a.storyId}-${a.kind}`}>
              <Link href={a.kind === "draft" ? editHref({ id: a.storyId }) : detailHref({ id: a.storyId }, "pages")} className="flex min-h-11 items-center gap-2 py-2 text-sm hover:text-ink">
                {a.kind === "draft" ? <FileClock className="size-4 shrink-0 text-warn" aria-hidden /> : <AlertTriangle className="size-4 shrink-0 text-warn" aria-hidden />}
                <span className="min-w-0 flex-1"><span className="font-medium">{a.name}</span> <span className="text-mute">— {a.detail}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Duplicate, archive and delete. Delete asks for a second click, and is only offered for never-published drafts without orders. */
export function MoreMenu({ r, actions }: { r: LibraryRow; actions: RowActions }) {
  const [open, setOpen] = useState(false);
  const [armed, setArmed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) { setArmed(false); return; }
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    box.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, [open]);
  const canDelete = r.currentVersion == null && r.orders === 0;
  const item = "flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm hover:bg-soft disabled:cursor-not-allowed disabled:opacity-45 md:pointer-fine:min-h-9";
  return (
    <div ref={box} className="relative">
      <IconButton icon={MoreHorizontal} label={`More actions for ${r.name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} />
      <AnimatePresence>
        {open && (
          <motion.div role="menu" aria-label={`More actions for ${r.name}`} variants={fadeScale} initial="hidden" animate="show" exit="exit" className="absolute right-0 top-12 z-30 w-64 rounded-xl border border-line bg-surface p-1.5 shadow-pop">
            <button role="menuitem" type="button" className={item} onClick={() => { setOpen(false); actions.onDuplicate(r); }}><Copy className="size-4" aria-hidden />Duplicate</button>
            <button role="menuitem" type="button" className={item} onClick={() => { setOpen(false); actions.onArchive(r); }}>
              {r.status === "archived" ? <><ArchiveRestore className="size-4" aria-hidden />Unarchive</> : <><Archive className="size-4" aria-hidden />Archive</>}
            </button>
            {armed ? (
              <div className="grid gap-2 rounded-lg bg-bad/10 p-2 text-sm" role="alert">
                <span>Delete {r.name} and its pages for good?</span>
                <span className="flex gap-2"><Button size="sm" variant="danger" onClick={() => { setOpen(false); actions.onDelete(r); }}>Delete</Button><Button size="sm" variant="ghost" onClick={() => setArmed(false)}>Keep</Button></span>
              </div>
            ) : (
              <button role="menuitem" type="button" className={cn(item, "text-bad")} disabled={!canDelete} onClick={() => setArmed(true)} title={canDelete ? undefined : r.currentVersion != null ? "Published stories can only be archived" : "Stories with orders can only be archived"}>
                <Trash2 className="size-4" aria-hidden />Delete{!canDelete && <span className="ml-auto text-xs text-mute">{r.currentVersion != null ? "published" : "has orders"}</span>}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Preview, History, Versions and Orders open over the Library; More holds duplicate, archive and delete. */
function QuickActions({ r, actions }: { r: LibraryRow; actions: RowActions }) {
  return (
    <div className="flex items-center gap-0.5">
      <IconButton icon={BookOpen} label={`Preview ${r.name}`} onClick={() => actions.onPreview(r)} disabled={!r.pages} />
      <IconButton icon={History} label="History" onClick={() => actions.onPanel(r, "history")} />
      <IconButton icon={Layers} label="Versions" onClick={() => actions.onPanel(r, "versions")} />
      <IconButton icon={ShoppingBag} label="Orders" onClick={() => actions.onPanel(r, "orders")} />
      <MoreMenu r={r} actions={actions} />
    </div>
  );
}

const meta = (r: LibraryRow) => `${r.pages} ${r.pages === 1 ? "page" : "pages"} · ${r.characters} ${r.characters === 1 ? "character" : "characters"} · ${r.orders} ${r.orders === 1 ? "order" : "orders"}`;

export function StoryCard({ r, actions }: { r: LibraryRow; actions: RowActions }) {
  const resume = r.status === "draft" || r.draftVersion != null;
  return (
    <motion.li layout="position" variants={listItem} initial="hidden" animate="show" exit="exit" className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface">
      <button type="button" onClick={() => actions.onPreview(r)} disabled={!r.pages} className="block aspect-[4/3] w-full bg-stage" aria-label={`Preview ${r.name}`}>
        {r.cover ? <img src={previewUrl(r.cover, 480)} alt="" loading="lazy" decoding="async" className="size-full object-contain" /> : <span className="grid size-full place-items-center text-sm text-mute">No pages yet</span>}
      </button>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start gap-2">
          <Link href={detailHref(r)} className="flex min-h-11 min-w-0 flex-1 items-center text-lg font-medium leading-tight hover:underline md:pointer-fine:min-h-0">{r.name}</Link>
          <StatusBadge r={r} />
        </div>
        <p className="text-sm text-mute"><span className="font-medium text-ink">{versionText(r)}</span> · {meta(r)}</p>
        <p className="text-xs text-mute">Edited <time dateTime={r.lastEdited}>{ago(r.lastEdited)}</time></p>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
          {resume
            ? <Link href={editHref(r)} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink underline-offset-4 hover:underline md:pointer-fine:min-h-9">{continueText(r)} →</Link>
            : <Link href={editHref(r)} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium md:pointer-fine:min-h-9"><Pencil className="size-4" aria-hidden />Edit</Link>}
          <QuickActions r={r} actions={actions} />
        </div>
      </div>
    </motion.li>
  );
}

export function StoryTable({ rows, actions }: { rows: LibraryRow[]; actions: RowActions }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
      <table className="w-full min-w-[56rem] text-sm">
        <caption className="sr-only">Stories</caption>
        <thead>
          <tr className="border-b border-line text-left text-xs text-mute">
            <th scope="col" className="py-2.5 pl-4 pr-2 font-medium">Story</th>
            <th scope="col" className="px-2 font-medium">Status</th>
            <th scope="col" className="px-2 font-medium">Version</th>
            <th scope="col" className="px-2 text-right font-medium">Pages</th>
            <th scope="col" className="px-2 text-right font-medium">Characters</th>
            <th scope="col" className="px-2 text-right font-medium">Orders</th>
            <th scope="col" className="px-2 font-medium">Last edited</th>
            <th scope="col" className="pr-3 text-right font-medium"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row" className="py-2 pl-4 pr-2 text-left font-normal">
                <span className="flex items-center gap-3">
                  <span className="size-11 shrink-0 overflow-hidden rounded-lg bg-stage">{r.cover && <img src={previewUrl(r.cover, 96)} alt="" loading="lazy" className="size-full object-contain" />}</span>
                  <Link href={detailHref(r)} className="font-medium hover:underline">{r.name}</Link>
                </span>
              </th>
              <td className="px-2"><StatusBadge r={r} /></td>
              <td className="px-2 tabular-nums">{versionText(r)}</td>
              <td className="px-2 text-right tabular-nums">{r.pages}</td>
              <td className="px-2 text-right tabular-nums">{r.characters}</td>
              <td className="px-2 text-right tabular-nums">{r.orders}</td>
              <td className="px-2 text-mute"><time dateTime={r.lastEdited}>{ago(r.lastEdited)}</time></td>
              <td className="pr-2"><span className="flex justify-end"><QuickActions r={r} actions={actions} /></span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
