"use client";

import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, ArrowLeft, BookOpen, CheckCircle2, Circle, Download, Image as ImageIcon, Loader2, RefreshCw, ServerOff, XCircle } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useOrder, useOrderAction, useOrderBook, usePdf } from "@/components/orders/data";
import { PageFlipper } from "@/components/stories/PageFlipper";
import { ORDER_STATUS, money } from "@/components/orders/status";
import { previewUrl } from "@/components/scenes/data";
import { Badge, Button, Card, EmptyState, Field, PageHeader, ProgressBar, StatusPill, cn, fieldCls } from "@/components/ui";
import { listItem, listStagger, notice } from "@/lib/motion";
import type { OrderView, ZoneState } from "@/orders/view";
import type { FeatureCard } from "@/pipeline/sheet";

type Person = OrderView["people"][number];
type Page = OrderView["pages"][number];

const STAGE = { child: "Child", teen: "Teen", adult: "Adult" } as Record<string, string>;
const PAGE_STATE = {
  queued: { pill: "info", label: "Waiting" },
  generating: { pill: "busy", label: "Generating" },
  done: { pill: "ok", label: "Done" },
  flagged: { pill: "warn", label: "Needs a look" },
  error: { pill: "bad", label: "Failed" },
} as const;
const ZONE_ICON: Record<ZoneState, { icon: typeof Circle; label: string; cls: string }> = {
  queued: { icon: Circle, label: "waiting", cls: "text-mute" },
  generating: { icon: Loader2, label: "generating", cls: "text-accent animate-spin" },
  retrying: { icon: RefreshCw, label: "trying again", cls: "text-accent" },
  passed: { icon: CheckCircle2, label: "passed", cls: "text-ok" },
  flagged: { icon: AlertTriangle, label: "needs a look", cls: "text-warn" },
};

const CARD_FIELDS: { key: Exclude<keyof FeatureCard, "notableFeatures">; label: string }[] = [
  { key: "hairColor", label: "Hair colour" },
  { key: "hairStyle", label: "Hair style" },
  { key: "skinTone", label: "Skin tone" },
  { key: "eyes", label: "Eyes" },
];

type CardDraft = Record<Exclude<keyof FeatureCard, "notableFeatures">, string> & { notableFeatures: string };
const toDraft = (c: FeatureCard | null): CardDraft => ({ hairColor: c?.hairColor ?? "", hairStyle: c?.hairStyle ?? "", skinTone: c?.skinTone ?? "", eyes: c?.eyes ?? "", notableFeatures: (c?.notableFeatures ?? []).join(", ") });
const fromDraft = (d: CardDraft): FeatureCard => ({ hairColor: d.hairColor.trim(), hairStyle: d.hairStyle.trim(), skinTone: d.skinTone.trim(), eyes: d.eyes.trim(), notableFeatures: d.notableFeatures.split(",").map((s) => s.trim()).filter(Boolean) });
const sameCard = (a: FeatureCard | null, b: FeatureCard) => !!a && JSON.stringify(fromDraft(toDraft(a))) === JSON.stringify(b);

/** Gate 1 for one child: their photo, what was read from it (editable), the sheets, and approve or remake. */
function SheetPanel({ orderId, person, status }: { orderId: string; person: Person; status: OrderView["status"] }) {
  const act = useOrderAction(orderId);
  const [draft, setDraft] = useState<CardDraft>(() => toDraft(person.featureCard));
  const cardKey = JSON.stringify(person.featureCard);
  // A new card arrives after a sheet is made: show it, unless the operator is mid-edit.
  const [seen, setSeen] = useState(cardKey);
  useEffect(() => { if (cardKey !== seen) { setDraft(toDraft(person.featureCard)); setSeen(cardKey); } }, [cardKey, seen, person.featureCard]);

  const made = person.sheets.length > 0;
  const approved = made && person.sheets.every((s) => s.approved);
  const busy = status === "sheets" && !made;
  const locked = !["approve", "error", "draft"].includes(status);
  const edited = fromDraft(draft);
  const cardChanged = !!person.featureCard && !sameCard(person.featureCard, edited);
  const cardValid = CARD_FIELDS.every((f) => edited[f.key].length > 0);
  const version = person.sheets[0]?.version ?? null;

  return (
    <Card className="grid gap-5 p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold">{person.name}</h3>
          <p className="text-xs text-mute">{person.gender === "boy" ? "Boy" : "Girl"}{" · "}<span className="font-mono">{`{${person.tag}}`}</span>{version ? <span className="font-mono"> · sheet v{version}</span> : null}{person.replaced > 0 ? ` · ${person.replaced} earlier kept` : null}</p>
        </div>
        {approved ? <StatusPill status="ok">Approved</StatusPill> : busy ? <StatusPill status="busy">Making the sheet…</StatusPill> : made ? <StatusPill status="warn">Waiting for approval</StatusPill> : <StatusPill status="info">No sheet yet</StatusPill>}
      </header>

      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <figure className="grid content-start gap-1.5">
          <Photo src={previewUrl(person.photoUrl, 320)} alt={`Photo of ${person.name}`} />
          <figcaption className="text-xs text-mute">Photo</figcaption>
        </figure>
        <div className="flex flex-wrap gap-3">
          {made ? person.sheets.map((s) => (
            <a key={s.stage} href={s.url} target="_blank" rel="noreferrer" className="grid gap-1.5 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              <img src={previewUrl(s.url, 480)} alt={`${person.name}'s ${STAGE[s.stage] ?? s.stage} character sheet`} className="h-48 w-auto max-w-full rounded-xl bg-stage object-contain" />
              <span className="text-xs text-mute">{STAGE[s.stage] ?? s.stage} sheet</span>
            </a>
          )) : (
            <div className="grid h-48 w-full place-items-center rounded-xl bg-stage text-sm text-mute">
              {busy ? <span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" aria-hidden />Making the sheet from the photo</span> : <span className="inline-flex items-center gap-2"><ImageIcon className="size-4" aria-hidden />The sheet appears here</span>}
            </div>
          )}
        </div>
      </div>

      {(person.photoCheck?.warnings.length ?? 0) > 0 && (
        <ul className="grid gap-1 text-sm text-warn">
          {person.photoCheck!.warnings.map((w) => <li key={w} className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{w}</li>)}
        </ul>
      )}

      {person.featureCard && (
        <fieldset className="grid gap-3" disabled={locked || act.isPending}>
          <legend className="mb-1 text-sm font-medium">What the sheet was drawn from</legend>
          <p className="-mt-1 text-xs text-mute">Read from the photo. Correct anything wrong, then regenerate: the sheet is drawn again from these words.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {CARD_FIELDS.map((f) => (
              <Field key={f.key} label={f.label}>
                <input className={fieldCls} value={draft[f.key]} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
              </Field>
            ))}
            <Field label="Notable features" hint="Separate with commas" className="sm:col-span-2">
              <input className={fieldCls} value={draft.notableFeatures} onChange={(e) => setDraft({ ...draft, notableFeatures: e.target.value })} />
            </Field>
          </div>
        </fieldset>
      )}

      {act.error && <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-bad"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{act.error.message}</p>}
      {!locked && made && (
        <div className="flex flex-wrap gap-2">
          {!approved && <Button loading={act.isPending && act.variables?.action === "approve"} disabled={act.isPending || cardChanged} onClick={() => act.mutate({ action: "approve", tag: person.tag })}>Approve {person.name}</Button>}
          <Button variant="secondary" icon={RefreshCw} loading={act.isPending && act.variables?.action === "regenerate"} disabled={act.isPending || (cardChanged && !cardValid)}
            onClick={() => act.mutate({ action: "regenerate", tag: person.tag, featureCard: cardChanged ? edited : undefined })}>
            {cardChanged ? "Regenerate with these details" : "Regenerate"}
          </Button>
          {cardChanged && <Button variant="ghost" onClick={() => setDraft(toDraft(person.featureCard))}>Undo changes</Button>}
        </div>
      )}
    </Card>
  );
}

function PageTile({ page }: { page: Page }) {
  const st = PAGE_STATE[page.state];
  const src = page.resultUrl ?? page.originalUrl;
  return (
    <motion.li variants={listItem} className="grid content-start gap-2 rounded-2xl border border-line bg-surface p-3">
      <a href={src} target="_blank" rel="noreferrer" className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <img src={previewUrl(src, 480)} alt={`${page.number != null ? `Page ${page.number}` : "Scene"}${page.resultUrl ? ", personalised" : ", original"}`} loading="lazy" className="aspect-[4/3] w-full rounded-lg bg-stage object-contain" />
      </a>
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-sm tabular-nums">{page.number != null ? `p. ${page.number}` : "Scene"}</span>
        <StatusPill status={st.pill}>{st.label}</StatusPill>
      </div>
      {page.zones.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Zones on this page">
          {page.zones.map((z) => {
            const zi = ZONE_ICON[z.state];
            return (
              <li key={z.id} title={z.reason ?? undefined} className="inline-flex items-center gap-1 rounded-md bg-soft px-2 py-0.5 text-xs">
                <zi.icon className={cn("size-3.5", zi.cls)} aria-hidden />
                {z.name}<span className="sr-only">: {zi.label}</span>
                {z.version > 1 && <span className="font-mono text-mute">v{z.version}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {page.reasons.length > 0 && <p className="text-xs text-warn">{page.reasons.join(" · ")}</p>}
    </motion.li>
  );
}

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const q = useOrder(id);
  const start = useOrderAction(id);
  const [bookOpen, setBookOpen] = useState(false);
  const book = useOrderBook(id, bookOpen);
  const pdf = usePdf(id);
  const o = q.data?.order;
  const workers = q.data?.workers;

  if (q.error) return <div className="grid gap-4"><BackLink /><p role="alert" className="text-sm text-bad">{q.error.message}</p></div>;
  if (!o) return <div className="grid gap-4"><BackLink /><p className="text-sm text-mute" role="status">Loading the order…</p></div>;

  const s = ORDER_STATUS[o.status];
  const finished = o.pages.filter((p) => p.state === "done" || p.state === "flagged" || p.state === "error").length;
  const gateOpen = o.people.every((p) => p.sheets.length > 0 && p.sheets.every((x) => x.approved));
  const waiting = o.status === "draft" || o.status === "sheets" || o.status === "running";

  return (
    <div className="grid gap-8">
      <div>
        <BackLink />
        <PageHeader
          title={o.name}
          subtitle={[o.story.name && `${o.story.name}${o.story.version ? ` v${o.story.version}` : ""}`, o.customer.name && `for ${o.customer.name}`].filter(Boolean).join(" · ")}
          actions={
            <div className="flex flex-wrap items-center gap-3">
              <StatusPill status={s.pill}>{s.label}</StatusPill>
              <span className="font-mono text-sm tabular-nums text-mute">{money(o.actualCost)} spent{o.estCost > 0 ? ` of about ${money(o.estCost)}` : ""}</span>
              {finished > 0 && <Button variant="secondary" icon={BookOpen} onClick={() => setBookOpen(true)}>Preview book</Button>}
              {o.status === "done" && (pdf.building || pdf.starting ? (
                <Button variant="secondary" loading aria-live="polite">Building PDF… <span className="font-mono tabular-nums">{clock(pdf.elapsed)}</span></Button>
              ) : pdf.ready ? (
                <>
                  <Button variant="secondary" icon={Download} onClick={pdf.download}>Download PDF</Button>
                  <Button variant="ghost" icon={RefreshCw} onClick={() => void pdf.build()}>Rebuild</Button>
                </>
              ) : (
                <Button variant="secondary" icon={Download} onClick={() => void pdf.build()}>{pdf.file?.stale ? "Rebuild PDF" : "Build PDF"}</Button>
              ))}
            </div>
          }
        />
        <AnimatePresence initial={false}>
          {waiting && workers === null && (
            <motion.p key="redis" variants={notice} initial="hidden" animate="show" exit="exit" role="alert" className="flex items-start gap-2 text-sm text-bad"><ServerOff className="mt-0.5 size-4 shrink-0" aria-hidden />The job queue is not reachable. Start Redis; nothing is made until it is back.</motion.p>
          )}
          {waiting && workers === 0 && (
            <motion.p key="worker" variants={notice} initial="hidden" animate="show" exit="exit" role="status" className="flex items-start gap-2 text-sm text-warn"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />No render worker is running. Jobs wait in the queue until one starts.</motion.p>
          )}
          {pdf.result && (
            <motion.p key="pdf" variants={notice} initial="hidden" animate="show" exit="exit" role="status" className={cn("flex items-start gap-2 text-sm", pdf.result.under300.length ? "text-warn" : "text-mute")}>
              {pdf.result.under300.length ? <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />}
              <span>
                PDF ready: {pdf.result.pages} pages, {(pdf.result.bytes / 1e9).toFixed(2)} GB, pictures lossless at full resolution.
                {pdf.result.under300.length > 0 && ` ${pdf.result.under300.length} ${pdf.result.under300.length === 1 ? "page prints" : "pages print"} under 300 DPI from the story art: ${pdf.result.under300.map((d) => `${d.page.replace("Page ", "p")} (${d.dpi})`).join(", ")}.`}
              </span>
            </motion.p>
          )}
          {pdf.building && (
            <motion.p key="pdf-wait" variants={notice} initial="hidden" animate="show" exit="exit" role="status" className="flex items-start gap-2 text-sm text-mute"><Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" aria-hidden />The PDF is being built on the server; this takes several minutes. Refreshing the page does not start another build; the download starts when it is ready.</motion.p>
          )}
          {pdf.error && (
            <motion.p key="pdf-err" variants={notice} initial="hidden" animate="show" exit="exit" role="alert" className="flex items-start gap-2 text-sm text-bad"><XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />The PDF could not be built: {pdf.error}</motion.p>
          )}
          {o.lastError && (
            <motion.p key="err" variants={notice} initial="hidden" animate="show" exit="exit" role="alert" className="flex items-start gap-2 text-sm text-bad"><XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />{o.lastError}</motion.p>
          )}
        </AnimatePresence>
        {(o.status === "draft" || (o.status === "error" && !gateOpen)) && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button loading={start.isPending} onClick={() => start.mutate({ action: "start" })}>{o.status === "error" ? "Try the sheets again" : "Start the character sheets"}</Button>
            {start.error && <p role="alert" className="text-sm text-bad">{start.error.message}</p>}
          </div>
        )}
      </div>

      <section aria-labelledby="sheets" className="grid gap-4">
        <div>
          <h2 id="sheets" className="text-xl">Character sheets</h2>
          <p className="text-sm text-mute">Check each child looks like their photo. Pages are made only after every sheet is approved.</p>
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          {o.people.map((p) => <SheetPanel key={p.tag} orderId={o.id} person={p} status={o.status} />)}
        </div>
      </section>

      <section aria-labelledby="pages" className="grid gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="pages" className="text-xl">Pages</h2>
            <p className="text-sm text-mute">{gateOpen ? "Only the personalised characters are redrawn; everything else stays as drawn." : "These pages start once the sheets are approved."}</p>
          </div>
          <span className="font-mono text-sm tabular-nums text-mute">{finished} / {o.pages.length}</span>
        </div>
        {gateOpen && o.pages.length > 0 && <ProgressBar value={(finished / o.pages.length) * 100} />}
        {o.pages.length === 0 ? <EmptyState icon={ImageIcon}>This order has no pages to make.</EmptyState> : (
          <motion.ul variants={listStagger} initial="hidden" animate="show" className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
            {o.pages.map((p) => <PageTile key={p.sceneId} page={p} />)}
          </motion.ul>
        )}
      </section>
      {o.status === "done" && <Badge tone="ok" icon={CheckCircle2}>All pages made. Review comes next.</Badge>}
      {bookOpen && <PageFlipper preview={book.data} loading={book.isPending} title={o.name} slots={book.data?.slots} onClose={() => setBookOpen(false)} />}
    </div>
  );
}

/** The child's photo, or a plain tile saying it is missing (never a broken image). */
function Photo({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="grid aspect-square w-32 place-items-center rounded-xl bg-stage px-2 text-center text-xs text-mute">Photo not found</span>;
  return <img src={src} alt={alt} onError={() => setFailed(true)} className="aspect-square w-32 rounded-xl bg-stage object-cover" />;
}

function BackLink() {
  return (
    <Link href="/orders" className="mb-3 inline-flex items-center gap-1.5 text-sm text-mute underline-offset-4 hover:text-ink hover:underline">
      <ArrowLeft className="size-4" aria-hidden />Orders
    </Link>
  );
}

/** Minutes and seconds, for a running timer. */
function clock(s: number): string {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
