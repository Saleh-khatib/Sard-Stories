"use client";

import { Archive, ArchiveRestore, BookOpen, CheckCircle2, Copy, FilePlus2, FileText, GitCompare, History as HistoryIcon, Loader2, Pencil, RotateCcw, Send, Trash2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Badge, Button, EmptyState, cn } from "../ui";
import { ago, useEvents, useStoryOrders, useVersions } from "./data";

const ICON: Record<string, LucideIcon> = {
  created: FilePlus2, draft_started: Pencil, step_saved: FileText, published: Send, restored: RotateCcw,
  archived: Archive, unarchived: ArchiveRestore, duplicated: Copy, deleted: Trash2,
};
const when = (iso: string) => new Date(iso).toLocaleString();
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function HistoryPanel({ storyId }: { storyId: string }) {
  const q = useEvents(storyId);
  if (q.isPending) return <Loading />;
  if (!q.data?.length) return <EmptyState icon={HistoryIcon}>No history yet.</EmptyState>;
  return (
    <ol className="relative grid gap-0 border-l border-line pl-5">
      {q.data.map((e) => {
        const Icon = ICON[e.action] ?? FileText;
        return (
          <li key={e.id} className="relative pb-4">
            <span className="absolute -left-[1.95rem] top-0.5 grid size-6 place-items-center rounded-full border border-line bg-surface"><Icon className="size-3.5 text-mute" aria-hidden /></span>
            <p className="text-sm"><span className="font-medium">{e.summary}</span>{e.version ? <span className="text-mute"> · v{e.version}</span> : null}</p>
            <p className="text-xs text-mute"><time dateTime={e.at} title={when(e.at)}>{ago(e.at)}</time> · {e.actor}</p>
          </li>
        );
      })}
    </ol>
  );
}

export function VersionsPanel({ storyId, onPreview, onRestore, onCompare, restoring }: { storyId: string; onPreview: (n: number) => void; onRestore: (n: number) => void; onCompare?: (older: number, n: number) => void; restoring: boolean }) {
  const q = useVersions(storyId);
  const [armed, setArmed] = useState<number | null>(null);
  if (q.isPending) return <Loading />;
  if (!q.data?.length) return <EmptyState icon={Send}>Not published yet. Publishing saves v1, frozen, with its own copy of every page.</EmptyState>;
  return (
    <ol className="grid divide-y divide-line">
      {q.data.map((v, i) => (
        <li key={v.number} className="grid gap-1.5 py-3">
          <div className="flex items-center gap-2">
            <span className="text-base font-medium tabular-nums">v{v.number}</span>
            {v.live && <Badge tone="ok" icon={CheckCircle2}>live</Badge>}
            <span className="ml-auto text-xs text-mute"><time dateTime={v.createdAt} title={when(v.createdAt)}>{ago(v.createdAt)}</time></span>
          </div>
          <p className="text-sm text-mute">{count(v.pages, "page")} · {count(v.characters, "character")} · {count(v.zones, "zone")}{v.basedOn ? ` · based on v${v.basedOn}` : ""}</p>
          {v.note && <p className="text-sm">{v.note}</p>}
          {armed === v.number ? (
            <div className="grid gap-2 rounded-lg bg-soft p-3 text-sm" role="alert">
              <span>Load v{v.number} as a new draft? The live version stays until you publish, and any unpublished work is kept as an autosave first.</span>
              <span className="flex gap-2"><Button size="sm" variant="secondary" loading={restoring} onClick={() => { setArmed(null); onRestore(v.number); }}>Restore as draft</Button><Button size="sm" variant="ghost" onClick={() => setArmed(null)}>Cancel</Button></span>
            </div>
          ) : (
            <span className="flex flex-wrap gap-1">
              <Button size="sm" variant="ghost" icon={BookOpen} onClick={() => onPreview(v.number)}>Preview</Button>
              {onCompare && q.data[i + 1] && <Button size="sm" variant="ghost" icon={GitCompare} onClick={() => onCompare(q.data[i + 1]!.number, v.number)}>Compare with v{q.data[i + 1]!.number}</Button>}
              <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setArmed(v.number)}>Restore</Button>
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

export function OrdersPanel({ storyId }: { storyId: string }) {
  const q = useStoryOrders(storyId);
  if (q.isPending) return <Loading />;
  if (!q.data?.length) return <EmptyState icon={FileText}>No orders use this story yet.</EmptyState>;
  return (
    <ol className="grid divide-y divide-line">
      {q.data.map((o) => (
        <li key={o.id} className="grid gap-0.5 py-3 text-sm">
          <div className="flex items-center gap-2">
            <span className="font-medium">{o.child ?? o.name}</span>
            <Badge tone="info">{o.storyVersion ? `v${o.storyVersion}` : "no version"}</Badge>
            <span className="ml-auto text-xs text-mute">{o.status}</span>
          </div>
          <p className="text-xs text-mute"><time dateTime={o.createdAt} title={when(o.createdAt)}>{ago(o.createdAt)}</time> · ${o.costUsd.toFixed(2)} · {o.id}</p>
        </li>
      ))}
    </ol>
  );
}

function Loading() {
  return <p className={cn("flex items-center gap-2 py-4 text-sm text-mute")}><Loader2 className="size-4 animate-spin" aria-hidden />Loading…</p>;
}
