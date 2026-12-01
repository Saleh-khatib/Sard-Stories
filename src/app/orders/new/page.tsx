"use client";

import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, BookOpen, CheckCircle2, ImagePlus, Loader2, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { checkPhoto, useCreateOrder, useOrderForm, type PersonInput } from "@/components/orders/data";
import { PageFlipper } from "@/components/stories/PageFlipper";
import { useLibrary, usePreview } from "@/components/stories/data";
import { Button, Check, EmptyState, Field, PageHeader, Segmented, cn, fieldCls } from "@/components/ui";
import type { PhotoCheck } from "@/db/schema";
import type { OrderSlot } from "@/orders/story-orders";
import { orderEstimate } from "@/pipeline/estimate";
import { renderTokens, type SlotValue } from "@/stories/tokens";

const money = (n: number) => `$${n.toFixed(2)}`;

/** One card per character the order can personalise: name, gender, photo, or kept as drawn when it is optional. */
function PersonCard({ slot, value, onChange, others, fullOn }: { slot: OrderSlot; value: PersonInput; onChange: (v: PersonInput) => void; /** The order's other personalised people, who can be painted in this character's place. */ others: { tag: string; name: string }[]; /** Pages where the story shows the full name ({tag.full}); empty hides the field. */ fullOn: number[] }) {
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const check = useMutation({ mutationFn: checkPhoto });
  useEffect(() => {
    if (!value.photo) { setUrl(null); return; }
    const u = URL.createObjectURL(value.photo);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [value.photo]);
  const choose = (f: File | undefined) => { if (!f) return; onChange({ ...value, photo: f }); check.mutate(f); };
  const c: PhotoCheck | undefined = check.data;
  const optional = slot.personalise === "optional";
  const id = `person-${slot.tag}`;

  return (
    <li className="grid gap-4 py-4 first:pt-0 last:pb-0" aria-labelledby={id}>
      <div className="flex flex-wrap items-center gap-2">
        <UserRound className="size-4 text-mute" aria-hidden />
        <h3 id={id} className="font-medium">{slot.name}</h3>
        <span className="font-mono text-xs text-mute">{`{${slot.tag}}`}</span>
        <span className="text-xs text-mute">· {slot.zones.length} {slot.zones.length === 1 ? "picture zone" : "picture zones"}</span>
        <span className="flex-1" />
        {optional && <Check label="Keep as drawn" checked={value.keep} onChange={() => onChange({ ...value, keep: !value.keep, standIn: undefined })} />}
      </div>
      {value.keep ? (
        <div className="grid gap-2 text-sm">
          <p className="text-mute">{value.standIn ? `${slot.name}'s places in the pictures show ${others.find((o) => o.tag === value.standIn)?.name ?? value.standIn} instead (for a family without them). The story text keeps ${slot.name}.` : `${slot.name} stays as drawn, with the name and gender in the story.`}</p>
          {others.length > 0 && (
            <div className="grid gap-1.5">
              <span id={`${id}-standin`} className="font-medium">Paint in their place</span>
              <Segmented id={`${id}-standin-pick`} label={`Who is painted in ${slot.name}'s place`} value={value.standIn ?? ""} onChange={(t) => onChange({ ...value, standIn: t || undefined })}
                options={[{ value: "", label: `${slot.name} as drawn` }, ...others.map((o) => ({ value: o.tag, label: o.name }))]} />
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="grid content-start gap-4">
            <Field label="Child's name" hint={slot.nameMaxLength ? `At most ${slot.nameMaxLength} letters in this story.` : undefined}>
              <input value={value.name} maxLength={slot.nameMaxLength ?? undefined} onChange={(e) => onChange({ ...value, name: e.target.value })} autoComplete="off" className={cn(fieldCls, "font-normal")} />
            </Field>
            {fullOn.length > 0 && (
              <Field label="Full name (optional)" hint={`Shown on ${fullOn.length === 1 ? "page" : "pages"} ${fullOn.join(", ")}${fullOn.includes(1) ? " (the cover)" : ""}. Left empty, the name is shown.`}>
                <input value={value.fullName ?? ""} onChange={(e) => onChange({ ...value, fullName: e.target.value })} autoComplete="off" className={cn(fieldCls, "font-normal")} />
              </Field>
            )}
            <div className="grid gap-1.5 text-sm font-medium">
              <span id={`${id}-g`}>Gender</span>
              <Segmented id={`${id}-gender`} label={`${slot.name}'s gender`} value={value.gender ?? ""} onChange={(g) => onChange({ ...value, gender: g as "boy" | "girl" })}
                options={slot.allowedGenders.map((g) => ({ value: g, label: g === "boy" ? "Boy" : "Girl" }))} />
            </div>
          </div>
          <div className="grid content-start gap-2">
            <span className="text-sm font-medium">Photo</span>
            <div className="flex flex-wrap items-start gap-3">
              <button type="button" onClick={() => input.current?.click()} className="grid size-28 shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-line bg-soft text-mute hover:text-ink">
                {url ? <img src={url} alt={`Photo for ${slot.name}`} className="size-full object-cover" /> : <ImagePlus className="size-6" aria-hidden />}
                <span className="sr-only">{url ? "Change the photo" : "Choose a photo"}</span>
              </button>
              <div className="grid min-w-0 flex-1 basis-40 justify-items-start gap-1.5 text-sm">
                <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={() => input.current?.click()}>{url ? "Change photo" : "Choose a photo"}</Button>
                {check.isPending && <p className="flex items-center gap-1.5 text-mute" role="status"><Loader2 className="size-4 animate-spin" aria-hidden />Checking the photo…</p>}
                {check.error && <p className="flex items-start gap-1.5 text-bad" role="alert"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{check.error.message}</p>}
                {c && c.warnings.length === 0 && <p className="flex items-center gap-1.5 text-ok" role="status"><CheckCircle2 className="size-4 shrink-0" aria-hidden />Good photo: one face, sharp, <span className="font-mono">{c.width} × {c.height}</span></p>}
                {c?.warnings.map((w) => <p key={w} className="flex items-start gap-1.5 text-warn" role="status"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{w}</p>)}
              </div>
            </div>
            <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
            <p className="text-xs text-mute">A clear photo of the child alone, facing the camera. It is kept with this order only.</p>
          </div>
        </div>
      )}
    </li>
  );
}

export default function NewOrderPage() {
  const router = useRouter();
  const lib = useLibrary({ status: "published", sort: "lastEdited" });
  const [storyId, setStoryId] = useState("");
  const form = useOrderForm(storyId);
  const flip = usePreview(storyId, form.data?.version ?? "live");
  const create = useCreateOrder();
  const [customer, setCustomer] = useState({ name: "", phone: "", notes: "" });
  const [people, setPeople] = useState<Record<string, PersonInput>>({});
  const [book, setBook] = useState(false);

  const stories = lib.data?.stories ?? [];
  useEffect(() => { if (!storyId && stories.length === 1) setStoryId(stories[0]!.id); }, [storyId, stories]);
  // A fresh card for each character the story can personalise.
  const slots = useMemo(() => (form.data?.slots ?? []).filter((s) => s.personalise !== "never"), [form.data]);
  // What was typed stays when the form data reloads; a story change brings other characters, so other cards.
  useEffect(() => {
    setPeople((m) => Object.fromEntries(slots.map((s) => [s.tag, m[s.tag] ?? { tag: s.tag, keep: false, name: "", gender: s.allowedGenders.length === 1 ? s.allowedGenders[0]! : null, photo: null }])));
  }, [slots]);

  const chosen = slots.filter((s) => people[s.tag] && !people[s.tag]!.keep);
  // The text reads with the names typed so far; a character left as drawn reads as drawn.
  const textSlots: Record<string, SlotValue> = Object.fromEntries((form.data?.slots ?? []).map((s) => {
    const p = people[s.tag];
    const drawn = { name: s.name, gender: s.gender ?? s.allowedGenders[0] ?? "boy" };
    return [s.tag, p && !p.keep && s.personalise !== "never" ? { name: p.name.trim() || s.name, fullName: p.fullName, gender: p.gender ?? drawn.gender } : drawn];
  }));
  const pageNo = new Map((flip.data?.pages ?? []).map((p) => [p.id, p.number]));
  const lines = (flip.data?.texts ?? []).filter((t) => /\{[A-Za-z]/.test(t.text));
  // The pages each character's full name shows on, for its card's full-name field.
  const fullOn = (tag: string) => [...new Set(lines.filter((t) => new RegExp(`\\{${tag}\\.full\\}`, "i").test(t.text)).map((t) => pageNo.get(t.pageId)).filter((n): n is number => n != null))].sort((x, y) => x - y);
  const est = form.data ? orderEstimate(chosen, form.data.estimate) : null;
  const missing = [
    !customer.name.trim() && "the customer's name",
    ...chosen.flatMap((s) => { const p = people[s.tag]!; return [!p.name.trim() && `${s.name}'s name`, !p.gender && `${s.name}'s gender`, !p.photo && `${s.name}'s photo`]; }),
  ].filter(Boolean) as string[];

  const submit = () => create.mutate({ storyId, customer, people: slots.map((s) => people[s.tag]!).filter(Boolean) }, { onSuccess: (o) => router.push(`/orders/${o.id}`) });

  return (
    <div className="grid gap-6">
      <PageHeader title="New order" subtitle="Choose the story, then enter each child. The story's text and pictures change for them." />

      <section aria-labelledby="o-story" className="grid gap-3 rounded-2xl border border-line bg-surface p-4">
        <h2 id="o-story" className="font-medium">Story</h2>
        {lib.isPending ? <p className="text-sm text-mute" role="status">Loading stories…</p> : stories.length === 0 ? (
          <EmptyState icon={BookOpen}>No published story yet. Publish one from Stories to take orders.</EmptyState>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {stories.map((s) => (
              <li key={s.id}>
                <button type="button" aria-pressed={s.id === storyId} onClick={() => setStoryId(s.id)}
                  className={cn("flex w-full items-center gap-3 rounded-xl border p-2 text-left text-sm", s.id === storyId ? "border-brand ring-1 ring-brand" : "border-line hover:bg-soft")}>
                  {s.cover ? <img src={s.cover} alt="" className="h-14 w-20 shrink-0 rounded-lg bg-stage object-contain" /> : <span className="h-14 w-20 shrink-0 rounded-lg bg-stage" />}
                  <span className="min-w-0">
                    <span className="line-clamp-2 font-medium">{s.name}</span>
                    <span className="block text-xs text-mute"><span className="font-mono">v{s.currentVersion}</span> · {s.pages} pictures</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {form.error && <p role="alert" className="text-sm text-bad">{form.error.message}</p>}
      </section>

      {form.data && (
        <>
          <section aria-labelledby="o-customer" className="grid gap-3 rounded-2xl border border-line bg-surface p-4">
            <h2 id="o-customer" className="font-medium">Customer</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name"><input value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} autoComplete="off" className={cn(fieldCls, "font-normal")} /></Field>
              <Field label="Phone" hint="Optional."><input value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} inputMode="tel" autoComplete="off" className={cn(fieldCls, "font-normal")} /></Field>
              <Field label="Delivery notes" hint="Optional." className="sm:col-span-2"><textarea rows={2} value={customer.notes} onChange={(e) => setCustomer({ ...customer, notes: e.target.value })} className={cn(fieldCls, "h-auto py-2 font-normal")} /></Field>
            </div>
          </section>

          <section aria-labelledby="o-people" className="grid gap-3 rounded-2xl border border-line bg-surface p-4">
            <h2 id="o-people" className="font-medium">{slots.length === 1 ? "The child" : "The children"}</h2>
            <ul className="grid divide-y divide-line">
              {slots.map((s) => people[s.tag] && <PersonCard key={s.tag} slot={s} value={people[s.tag]!} onChange={(v) => setPeople((m) => ({ ...m, [s.tag]: v }))} others={chosen.filter((o) => o.tag !== s.tag).map((o) => ({ tag: o.tag, name: people[o.tag]!.name.trim() || o.name }))} fullOn={fullOn(s.tag)} />)}
            </ul>
          </section>

          <section aria-labelledby="o-text" className="grid gap-3 rounded-2xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 id="o-text" className="flex-1 font-medium">How the story reads</h2>
              <Button variant="secondary" size="sm" icon={BookOpen} disabled={!flip.data} onClick={() => setBook(true)}>Read it in the book</Button>
            </div>
            {lines.length === 0 ? <p className="text-sm text-mute">{flip.isPending ? "Loading the text…" : "This version's text has no names or he/she words to change."}</p> : (
              <ul className="grid max-h-80 divide-y divide-line overflow-y-auto text-sm">
                {lines.map((t) => <li key={t.id} className="flex gap-3 py-2"><span className="w-10 shrink-0 font-mono text-xs text-mute">p{pageNo.get(t.pageId)}</span><span className="whitespace-pre-line">{renderTokens(t.text, textSlots)}</span></li>)}
              </ul>
            )}
          </section>

          <section aria-labelledby="o-go" className="grid gap-3 rounded-2xl border border-line bg-surface p-4">
            <h2 id="o-go" className="sr-only">Create the order</h2>
            {est && (
              <p className="text-sm">
                Estimated cost <span className="font-mono font-medium">about {money(est.usd)}</span>
                <span className="text-mute"> · {est.zones} picture zones · {form.data.estimate.candidates} candidates each, plus {form.data.estimate.retryPct}% for retries</span>
                {est.unpriced.length > 0 && <span className="block text-warn">No price in Settings for {est.unpriced.join(", ")}: not counted.</span>}
              </p>
            )}
            {missing.length > 0 && <p className="text-sm text-mute">Still needed: {missing.join(", ")}.</p>}
            {create.error && <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-bad"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{create.error.message}</p>}
            <span><Button loading={create.isPending} disabled={missing.length > 0 || chosen.length === 0} onClick={submit}>Create order</Button></span>
            <p className="text-xs text-mute">Creating the order starts each child's character sheet. You approve the sheets before any page is made.</p>
          </section>
        </>
      )}
      {book && <PageFlipper preview={flip.data} loading={flip.isPending} title={form.data?.name ?? ""} slots={textSlots} onClose={() => setBook(false)} />}
    </div>
  );
}
