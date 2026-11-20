"use client";

import { AlertTriangle, ArrowLeftRight, BookOpen, CheckCircle2, GitCompare, Minus, Pencil, Plus, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { listItem } from "@/lib/motion";
import type { PageMapping, Problem } from "@/stories/validate";
import { previewUrl } from "../scenes/data";
import { Badge, Card, Check, EmptyState, Field, IconButton, Segmented, StatusPill, cn, fieldCls } from "../ui";
import type { DraftView } from "../wizard/data";
import { useCompare, type Comparison, type VersionSummary } from "./data";

type CheckData = { ok: boolean; problems: Problem[]; warnings: string[]; pages: PageMapping[] };
type Ref = number | "working";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
export const mappingHref = (storyId: string, pageId?: string) => `/stories/${storyId}/edit/mapping${pageId ? `?page=${encodeURIComponent(pageId)}` : ""}`;

/* ─── Overview ─────────────────────────────────────────────────────────────── */

export function OverviewTab({ draft, check, versions, orders, onPreview, onPages }: {
  draft: DraftView; check: CheckData | undefined; versions: number | undefined; orders: number | undefined; onPreview: () => void; onPages: () => void;
}) {
  const s = draft.story;
  const mapped = check?.pages.filter((p) => p.mapped).length;
  const zones = check?.pages.reduce((a, p) => a + p.zones, 0);
  const stats: [string, string | number | undefined][] = [
    ["Pages", draft.pages.length], ["Mapped", mapped == null ? undefined : `${mapped} of ${draft.pages.length}`], ["Zones", zones],
    ["Text blocks", draft.texts.length], ["Versions", versions], ["Orders", orders],
  ];
  const main = draft.characters.filter((c) => c.role === "main");
  const secondary = draft.characters.filter((c) => c.role !== "main");
  const cover = draft.pages[0];
  const ages = s.settings.ageMin == null && s.settings.ageMax == null ? null : `${s.settings.ageMin ?? "?"}–${s.settings.ageMax ?? "?"} years`;
  const spreads = draft.pages.filter((p) => p.layout === "spread").length;
  const settings: [string, ReactNode][] = [
    ["Art style", s.settings.artStyle || null],
    ["For ages", ages],
    ["Language", s.settings.language ? `${s.settings.language}${s.settings.readingDirection === "rtl" ? " · reads right to left" : ""}` : null],
    ["Accent colour", s.settings.accentColor ? <span className="inline-flex items-center gap-2"><span className="size-4 rounded-full ring-1 ring-inset ring-ink/20" style={{ background: s.settings.accentColor }} aria-hidden /><span className="font-mono text-xs">{s.settings.accentColor}</span></span> : null],
    ["Page size", s.settings.pageWidthMm && s.settings.pageHeightMm ? <span className="font-mono text-xs">{s.settings.pageWidthMm} × {s.settings.pageHeightMm} mm{spreads ? ` · ${plural(spreads, "spread")}` : ""}</span> : null],
    ["Tags", s.settings.tags.length ? <span className="flex flex-wrap gap-1">{s.settings.tags.map((t) => <Badge key={t}>{t}</Badge>)}</span> : null],
    ["Created", date(s.createdAt)],
    ["Last edited", date(s.updatedAt)],
  ];

  return (
    <div className="grid gap-4">
      <Card className="!p-0">
        <dl className="grid grid-cols-2 divide-line sm:grid-cols-3 lg:grid-cols-6 lg:divide-x">
          {stats.map(([k, v]) => (
            <div key={k} className="px-5 py-4">
              <dt className="text-xs font-medium text-mute">{k}</dt>
              <dd className="mt-0.5 font-mono text-2xl tabular-nums">{v ?? "–"}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {s.draftVersion != null && s.status !== "archived" && check && <PublishReadiness draft={draft} check={check} onPages={onPages} />}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <button type="button" onClick={onPreview} disabled={!cover} aria-label={`Open ${s.name} as a book`}
          className="group block overflow-hidden rounded-2xl border border-line bg-surface text-left">
          <span className="block overflow-hidden bg-stage">
            {cover ? <img src={previewUrl(cover.url, 960)} alt="" className="aspect-[4/3] w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]" />
              : <span className="grid aspect-[4/3] place-items-center text-mute">No pages yet</span>}
          </span>
          <span className="flex items-center justify-center gap-2 border-t border-line py-3 text-sm font-medium"><BookOpen className="size-4" aria-hidden />Open the book</span>
        </button>

        <div className="grid content-start gap-4">
          <Card className="!p-4">
            <h2 className="mb-2 text-lg">Settings</h2>
            <dl className="grid divide-y divide-line text-sm">
              {settings.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-3 py-2">
                  <dt className="text-mute">{k}</dt>
                  <dd>{v ?? <span className="text-mute">Not set</span>}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card className="!p-4">
            <h2 className="mb-2 text-lg">Characters</h2>
            {!draft.characters.length ? <p className="text-sm text-mute">No characters yet.</p> : (
              <dl className="grid gap-3 text-sm">
                <CharacterGroup title="Main" people={main} empty="No main character yet: every order needs one." />
                <CharacterGroup title="Secondary" people={secondary} empty="None." />
              </dl>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function CharacterGroup({ title, people, empty }: { title: string; people: DraftView["characters"]; empty: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-mute">{title}</dt>
      <dd>
        {!people.length ? <p className="py-1 text-mute">{empty}</p> : (
          <ul className="divide-y divide-line">
            {people.map((c) => (
              <li key={c.id} className="flex flex-wrap items-baseline gap-x-2 py-1.5">
                <span className="font-medium">{c.name}</span>
                <span className="font-mono text-xs text-mute">{`{${c.tag}}`}</span>
                {c.ages.length > 0 && <span className="text-xs text-mute">{c.ages.map((a) => a.ageYears != null ? `${a.name} (${a.ageYears})` : a.name).join(", ")}</span>}
              </li>
            ))}
          </ul>
        )}
      </dd>
    </div>
  );
}

/** What stands between the draft and the next version. */
function PublishReadiness({ draft, check, onPages }: { draft: DraftView; check: CheckData; onPages: () => void }) {
  const n = draft.story.draftVersion!;
  const unmapped = check.problems.filter((p) => p.code === "unmapped").length;
  const other = check.problems.filter((p) => p.code !== "unmapped");
  return (
    <Card className="!p-4" aria-label={`Before publishing v${n}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg">Before publishing v{n}</h2>
        {check.ok ? <StatusPill status="ok">Ready to publish</StatusPill> : <StatusPill status="warn">{plural(check.problems.length, "thing")} to fix</StatusPill>}
      </div>
      {(other.length > 0 || unmapped > 0 || check.warnings.length > 0) && (
        <ul className="mt-2 grid divide-y divide-line text-sm">
          {unmapped > 0 && (
            <li className="flex flex-wrap items-center gap-2 py-2">
              <AlertTriangle className="size-4 shrink-0 text-warn" aria-hidden />
              <span className="flex-1">{unmapped} of {draft.pages.length} pages are not mapped yet.</span>
              <button type="button" onClick={onPages} className="inline-flex min-h-11 items-center text-sm font-medium underline-offset-4 hover:underline md:pointer-fine:min-h-8">See the pages</button>
            </li>
          )}
          {other.map((p, i) => <li key={i} className="flex items-center gap-2 py-2"><AlertTriangle className="size-4 shrink-0 text-warn" aria-hidden />{p.message}</li>)}
          {check.warnings.map((w) => <li key={w} className="flex items-center gap-2 py-2 text-mute"><Minus className="size-4 shrink-0" aria-hidden />{w}</li>)}
        </ul>
      )}
    </Card>
  );
}

/* ─── Pages ────────────────────────────────────────────────────────────────── */

type PageFilter = "all" | "todo" | "mapped";

export function PagesTab({ draft, check, editable }: { draft: DraftView; check: CheckData | undefined; editable: boolean }) {
  const [filter, setFilter] = useState<PageFilter>("all");
  const map = useMemo(() => new Map((check?.pages ?? []).map((p) => [p.pageId, p])), [check]);
  const state = (p: DraftView["pages"][number]) => (p.noCharacters ? "none" : map.get(p.id)?.mapped ? "mapped" : "todo");
  const todo = draft.pages.filter((p) => state(p) === "todo").length;
  const shown = draft.pages.filter((p) => filter === "all" || (filter === "todo" ? state(p) === "todo" : state(p) !== "todo"));
  if (!draft.pages.length) return <EmptyState icon={BookOpen}>No pages yet. Add them in the Pages step of the editor.</EmptyState>;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented id="detail-pages" label="Show" value={filter} onChange={setFilter} options={[
          { value: "all", label: `All ${draft.pages.length}` }, { value: "todo", label: `To map ${todo}` }, { value: "mapped", label: `Mapped ${draft.pages.length - todo}` }]} />
        {editable && <p className="text-sm text-mute">Open a page to map it in the editor.</p>}
      </div>
      {!shown.length ? <EmptyState icon={CheckCircle2}>{filter === "todo" ? "Every page is mapped." : "No pages match."}</EmptyState> : (
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" aria-label="Pages">
          {shown.map((p) => {
            const m = map.get(p.id);
            const st = state(p);
            const texts = draft.texts.filter((t) => t.pageId === p.id);
            const body = (
              <>
                <span className="relative block overflow-hidden rounded-lg bg-stage">
                  <img src={previewUrl(p.url, 320)} alt="" loading="lazy" decoding="async" className="aspect-square w-full object-contain" />
                </span>
                <span className="mt-2 flex items-center gap-2">
                  <span className="text-sm font-medium tabular-nums">Page {p.number}{p.layout !== "single" && <span className="ml-1.5 text-xs font-normal text-mute">{p.layout}</span>}</span>
                  <span className="ml-auto">
                    {st === "mapped" ? <StatusPill status="ok">Mapped</StatusPill> : st === "none" ? <Badge icon={Minus}>No one</Badge> : <StatusPill status="warn">To map</StatusPill>}
                  </span>
                </span>
                <span className="mt-0.5 block text-xs text-mute">{plural(m?.zones ?? 0, "zone")} · {plural(texts.length, "text")}</span>
                {m?.reason && <span className="mt-1 block text-xs text-warn">{m.reason}</span>}
                {texts[0]?.text && <span className="mt-1 line-clamp-2 block text-xs">{texts[0].text}</span>}
              </>
            );
            return (
              <li key={p.id}>
                {editable
                  ? <Link href={mappingHref(draft.story.id, p.id)} aria-label={`Page ${p.number}, ${st === "mapped" ? "mapped" : st === "none" ? "no one to swap" : "not mapped yet"}: open in the editor`} className="block h-full rounded-xl border border-line bg-surface p-2 hover:bg-soft">{body}</Link>
                  : <div className="h-full rounded-xl border border-line bg-surface p-2">{body}</div>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/* ─── Compare ──────────────────────────────────────────────────────────────── */

/** The pair to compare first: the live version and the draft, or the two newest versions. */
export function defaultPair(versions: VersionSummary[], draftVersion: number | null): [Ref, Ref] | null {
  const live = versions.find((v) => v.live)?.number ?? versions[0]?.number;
  if (draftVersion != null && live != null) return [live, "working"];
  if (versions.length >= 2) return [versions[1]!.number, versions[0]!.number];
  return null;
}

const STATUS_LABEL = { same: "Unchanged", changed: "Changed", added: "Added", removed: "Removed" } as const;

export function CompareView({ storyId, versions, draftVersion, pair, setPair }: {
  storyId: string; versions: VersionSummary[]; draftVersion: number | null; pair: [Ref, Ref] | null; setPair: (p: [Ref, Ref]) => void;
}) {
  const [showSame, setShowSame] = useState(false);
  const refs: { value: string; label: string }[] = [
    ...(draftVersion != null ? [{ value: "working", label: `Draft v${draftVersion} (not published)` }] : []),
    ...versions.map((v) => ({ value: String(v.number), label: `v${v.number}${v.live ? " (live)" : ""}` })),
  ];
  const [a, b] = pair ?? [null, null];
  const q = useCompare(storyId, a, b);
  useEffect(() => setShowSame(false), [a, b]);
  if (refs.length < 2 || !pair) {
    return <EmptyState icon={GitCompare}>{versions.length ? "Only one version so far. Compare shows what changed once there is a draft or a second version." : "Not published yet, so there is nothing to compare."}</EmptyState>;
  }
  const parse = (v: string): Ref => (v === "working" ? "working" : Number(v));
  const c = q.data;
  const pages = c?.pages.filter((d) => showSame || d.status !== "same") ?? [];

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="From" className="w-52">
          <select className={cn(fieldCls, "font-normal")} value={String(a)} onChange={(e) => setPair([parse(e.target.value), b!])}>
            {refs.map((r) => <option key={r.value} value={r.value} disabled={r.value === String(b)}>{r.label}</option>)}
          </select>
        </Field>
        <IconButton icon={ArrowLeftRight} label="Swap the two versions" onClick={() => setPair([b!, a!])} />
        <Field label="To" className="w-52">
          <select className={cn(fieldCls, "font-normal")} value={String(b)} onChange={(e) => setPair([a!, parse(e.target.value)])}>
            {refs.map((r) => <option key={r.value} value={r.value} disabled={r.value === String(a)}>{r.label}</option>)}
          </select>
        </Field>
      </div>

      {q.isError ? <p role="alert" className="flex items-center gap-2 text-sm text-bad"><AlertTriangle className="size-4" aria-hidden />{(q.error as Error).message}</p>
        : !c ? <p className="py-6 text-sm text-mute" role="status">Comparing {String(a) === "working" ? "the draft" : `v${a}`} with {String(b) === "working" ? "the draft" : `v${b}`}…</p> : (
        <>
          <div className="flex flex-wrap items-center gap-2" aria-live="polite">
            <p className="text-sm font-medium">{c.a} → {c.b}</p>
            <StatusPill status={c.counts.changed ? "warn" : "info"}>{plural(c.counts.changed, "page")} changed</StatusPill>
            {c.counts.added > 0 && <StatusPill status="ok">{c.counts.added} added</StatusPill>}
            {c.counts.removed > 0 && <StatusPill status="bad">{c.counts.removed} removed</StatusPill>}
            <Badge>{c.counts.same} unchanged</Badge>
            <span className="ml-auto"><Check label="Show unchanged pages" checked={showSame} onChange={() => setShowSame((v) => !v)} /></span>
          </div>

          {/* Rows inside the Compare card are split by dividers, not boxed again. */}
          <section aria-label="Story changes" className="border-t border-line pt-3">
            <h3 className="mb-1 text-base font-medium">Story</h3>
            {!c.story.length ? <p className="text-sm text-mute">Name, settings and characters are the same.</p> : (
              <ul className="grid divide-y divide-line text-sm">{c.story.map((s) => <li key={s} className="py-1.5">{s}</li>)}</ul>
            )}
          </section>

          {!pages.length ? <p className="flex items-center gap-2 border-t border-line pt-3 text-sm text-mute"><CheckCircle2 className="size-4" aria-hidden />No page changed.</p> : (
            <ol className="grid divide-y divide-line border-t border-line" aria-label="Pages compared">
              <AnimatePresence initial={false}>
                {pages.map((d) => <PageRow key={d.pageId} d={d} c={c} />)}
              </AnimatePresence>
            </ol>
          )}
        </>
      )}
    </div>
  );
}

function PageRow({ d, c }: { d: Comparison["pages"][number]; c: Comparison }) {
  const n = d.b?.number ?? d.a?.number;
  return (
    <motion.li variants={listItem} initial="hidden" animate="show" exit="exit" className="grid gap-3 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_16rem]">
      <Side label={c.a} side={d.a} missing="Not in this version" />
      <Side label={c.b} side={d.b} missing="Not in this version" />
      <div className="grid content-start gap-1.5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium tabular-nums">Page {n}</span>
          {d.status === "same" ? <Badge>{STATUS_LABEL.same}</Badge>
            : d.status === "added" ? <StatusPill status="ok">{STATUS_LABEL.added}</StatusPill>
              : d.status === "removed" ? <StatusPill status="bad">{STATUS_LABEL.removed}</StatusPill>
                : <StatusPill status="warn">{STATUS_LABEL.changed}</StatusPill>}
        </div>
        {d.status !== "same" && (
          <ul className="grid gap-1 text-sm">
            {d.changes.map((x, i) => (
              <li key={i} className="flex items-start gap-1.5">
                {d.status === "added" ? <Plus className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden /> : d.status === "removed" ? <Trash2 className="mt-0.5 size-3.5 shrink-0 text-bad" aria-hidden /> : <Pencil className="mt-0.5 size-3.5 shrink-0 text-mute" aria-hidden />}
                <span>{x}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </motion.li>
  );
}

function Side({ label, side, missing }: { label: string; side: Comparison["pages"][number]["a"]; missing: string }) {
  return (
    <figure className="grid gap-1">
      <figcaption className="text-xs font-medium text-mute">{label}{side ? ` · page ${side.number}` : ""}</figcaption>
      {side
        ? <img src={previewUrl(side.url, 480)} alt={`${label}, page ${side.number}`} loading="lazy" decoding="async" className="aspect-[4/3] w-full rounded-lg bg-stage object-contain" />
        : <span className="grid aspect-[4/3] place-items-center rounded-lg border border-dashed border-line text-sm text-mute">{missing}</span>}
    </figure>
  );
}
