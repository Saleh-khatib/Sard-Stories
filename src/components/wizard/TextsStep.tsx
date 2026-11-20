"use client";

import { AlertTriangle, ArrowRight, BookOpen, CheckCircle2, LayoutTemplate, Plus, Trash2, Undo2, UserRound } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { listItem } from "@/lib/motion";
import { bookPages, coverFront, storyPageSize, textPlacement } from "@/stories/book";
import { pxPerMm } from "@/stories/text-style";
import { renamable, textCharacter, type TextCharacter } from "@/stories/characters";
import { findNames, genderedToken, renderTokens, tokenChoices, tokeniseHit, tokenProblems, type Gender, type NameHit, type SlotValue } from "@/stories/tokens";
import { previewUrl } from "../scenes/data";
import { Button, Field, IconButton, Kbd, cn, fieldCls } from "../ui";
import type { DraftView } from "./data";
import { PageFlipper } from "../stories/PageFlipper";
import { useTextKit, wordsOf } from "../stories/text-layer";
import { usePreview as useBookPreview } from "../stories/data";
import { PagePlacer } from "./PagePlacer";
import { TokenReview } from "./TokenReview";
import { CharactersCard, PreviewBar, slotsOf, usePreview } from "./TextCharacters";
import type { StepProps } from "./Wizard";

type Block = DraftView["texts"][number];
type Saved = { id: string; pageId: string; style: string; text: string; textAr: string | null; plainNames?: string[]; look?: null };
type Rules = { tags: string[]; ages: Record<string, string>; allowed: Record<string, Gender[]> };

/**
 * The words on each page, with the story's characters as variables. Tokens fill in each child: {dana} the name,
 * {dana.he} the pronoun, {dana:son|daughter} any gendered word. Names written as plain words are found and turned
 * into tokens one by one. The preview reads the text with any names and genders. Every block saves when you leave it.
 */
export function TextsStep({ draft, options, actions, advance, setError }: StepProps) {
  const characters = useMemo(() => (draft?.characters ?? []).map(textCharacter), [draft?.characters]);
  const { preview, setPreview, longest, setLongest } = usePreview(characters);
  const [charErr, setCharErr] = useState<string | null>(null);
  // One page at a time is open for placing its text.
  const [placing, setPlacing] = useState<string | null>(null);
  const [book, setBook] = useState(false);
  const flip = useBookPreview(book && draft ? draft.story.id : "", "working");
  const styles = options?.textStyles;
  const kit = useTextKit(styles);
  if (!draft) return null;
  const rtl = draft.story.settings.readingDirection === "rtl";
  const size = storyPageSize(draft.story.settings);
  const safeMm = options?.textSafeMm ?? 10;
  const printed = bookPages(draft.pages, rtl);
  const longestName = options?.longestName ?? "Christopherson";
  const slots = slotsOf(characters, preview, longest ? longestName : null);
  const rules: Rules = {
    tags: characters.map((c) => c.tag),
    ages: Object.fromEntries(draft.characters.flatMap((c) => c.ages.map((a) => [a.tag, c.tag]))),
    allowed: Object.fromEntries(characters.map((c) => [c.tag, c.allowedGenders])),
  };
  const styleNames = styles?.map((s) => s.name) ?? [];
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const named = renamable(characters);
  // Named by the book pages it prints on: with a cover first, picture 2 is pages 1 and 2.
  const whereOf = (p: DraftView["pages"][number]) => {
    const onBook = printed.filter((x) => x.pageId === p.id).map((x) => x.number);
    return p.layout === "cover" ? "the cover" : onBook.length > 1 ? `pages ${onBook.join("–")}` : onBook.length ? `page ${onBook[0]}` : `picture ${p.number}`;
  };
  const plainCount = draft.texts.reduce((n, t) => n + findNames(t.text, named, t.plainNames).length + findNames(t.textAr ?? "", named, t.plainNames).length, 0);

  return (
    <div className="grid gap-6">
      <CharactersCard characters={characters} error={charErr}
        onPatch={(castId, body) => { setCharErr(null); actions.character.mutate({ castId, body }, { onError: (e) => setCharErr(e instanceof Error ? e.message : String(e)) }); }} />

      <PreviewBar characters={characters} preview={preview} setPreview={setPreview} longest={longest} setLongest={setLongest} longestName={longestName}
        action={<Button variant="secondary" icon={BookOpen} disabled={!draft.pages.length} onClick={() => setBook(true)}>Read it in the book</Button>} />

      <TokenReview texts={draft.texts} cast={characters} saving={actions.editTexts.isPending}
        where={(id) => { const p = draft.pages.find((x) => x.id === id); if (!p) return ""; const w = whereOf(p); return `${w[0]!.toUpperCase()}${w.slice(1)} (picture ${p.number})`; }}
        onApply={(edits, done) => actions.editTexts.mutate(edits, { onSuccess: done, onError: fail })} />

      {plainCount > 0 && (
        <p className="flex items-start gap-2 text-sm" role="status">
          <UserRound className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
          <span>{plainCount === 1 ? "A character's name is written as plain words once." : `Character names are written as plain words ${plainCount} times.`} Each one is marked below: make it a token so it changes with each child, or leave it if it is someone else.</span>
        </p>
      )}

      <ol className="grid divide-y divide-line rounded-2xl border border-line bg-surface">
        {draft.pages.map((p) => {
          const blocks = draft.texts.filter((t) => t.pageId === p.id);
          const open = placing === p.id;
          const placed = blocks.filter((b) => b.box).length;
          const off = blocks.some((b) => { if (!b.box) return false; const w = textPlacement(b.box, p, size, safeMm); return w.crossesFold || !!w.outsideSafe; });
          // With the preview's names, in the style's font at the book's size.
          const overflow = !!kit && blocks.some((b) => b.box && kit.fit(renderTokens(wordsOf(b, rtl).words, slots), b.box, b, size ? pxPerMm(p, size) : null).overflow);
          const where = whereOf(p);
          return (
            <li key={p.id} className="grid gap-4 p-4 sm:grid-cols-[6rem_minmax(0,1fr)]">
              <div className="flex items-start gap-3 sm:block">
                <img src={previewUrl(p.url, 200)} alt="" className="size-20 rounded-lg bg-stage object-contain sm:size-24" />
                <div className="sm:mt-1">
                  <p className="text-sm font-medium tabular-nums">{where[0]!.toUpperCase() + where.slice(1)}</p>
                  <p className="text-xs tabular-nums text-mute">{p.layout === "cover" ? "Front and back" : `Picture ${p.number}`}</p>
                  {blocks.length > 0 && (
                    <p className={cn("mt-1 flex items-center gap-1 text-xs", off || overflow ? "text-warn" : placed === blocks.length ? "text-ok" : "text-mute")}>
                      {off || overflow ? <AlertTriangle className="size-3.5" aria-hidden /> : placed === blocks.length ? <CheckCircle2 className="size-3.5" aria-hidden /> : null}
                      {overflow ? "Does not fit" : off ? "Needs moving" : `${placed} of ${blocks.length} placed`}
                    </p>
                  )}
                </div>
              </div>
              <div className="grid gap-3">
                <AnimatePresence initial={false}>
                  {blocks.map((b) => (
                    <motion.div key={b.id} layout="position" variants={listItem} initial="hidden" animate="show" exit="exit">
                      <TextBlockEditor block={b} styles={styleNames} characters={characters} rules={rules} slots={slots}
                        onSave={(t) => actions.saveText.mutate(t, { onError: fail })}
                        onDelete={() => actions.deleteText.mutate(b.id, { onError: fail })} />
                    </motion.div>
                  ))}
                </AnimatePresence>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" icon={Plus} loading={actions.saveText.isPending && actions.saveText.variables?.pageId === p.id && !actions.saveText.variables?.id}
                    onClick={() => actions.saveText.mutate({ pageId: p.id, style: newStyle(blocks, styleNames), text: "" }, { onError: fail })}>
                    Add text to {where}
                  </Button>
                  {blocks.length > 0 && (
                    <Button size="sm" variant={open ? "secondary" : "ghost"} icon={LayoutTemplate} aria-expanded={open} onClick={() => setPlacing(open ? null : p.id)}>
                      {open ? "Done placing" : "Place on the page"}
                    </Button>
                  )}
                </div>
              </div>
              {open && (
                <div className="min-w-0 sm:col-span-2">
                  <PagePlacer page={p} blocks={blocks} slots={slots} rtl={rtl} size={size} safeMm={safeMm} kit={kit} book={printed.filter((x) => x.pageId === p.id)} front={coverFront(draft.story.settings)}
                    onBox={(b, box) => actions.placeText.mutate({ textId: b.id, box }, { onError: fail })} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <Button size="lg" icon={ArrowRight} onClick={() => void advance()} className="justify-self-center px-10">Continue</Button>
      <AnimatePresence>
        {book && <PageFlipper key="book" preview={flip.data} loading={flip.isPending} title={draft.story.name} slots={slots} onClose={() => setBook(false)} />}
      </AnimatePresence>
    </div>
  );
}

/** A new text takes the style of the page's last text, else the story's body style, else the first style. */
const newStyle = (blocks: Block[], names: string[]) => blocks[blocks.length - 1]?.style ?? names.find((n) => /narrat|body/i.test(n)) ?? names[0] ?? "Narration";

type Which = "text" | "textAr";

function TextBlockEditor({ block, styles, characters, rules, slots, onSave, onDelete }: { block: Block; styles: string[]; characters: TextCharacter[]; rules: Rules; slots: Record<string, SlotValue>; onSave: (t: Saved) => void; onDelete: () => void }) {
  const [style, setStyle] = useState(block.style);
  const [text, setText] = useState(block.text);
  const [textAr, setTextAr] = useState(block.textAr ?? "");
  const [focused, setFocused] = useState(false);
  const [armed, setArmed] = useState(false);
  const [arOpen, setArOpen] = useState(!!block.textAr);
  const area = useRef<HTMLTextAreaElement>(null);
  const areaAr = useRef<HTMLTextAreaElement>(null);
  // The field tokens go into: the one last typed in.
  const target = useRef<Which>("text");
  // A field keeps its cursor when it loses focus; one never clicked into takes tokens at its end.
  const touched = useRef<Partial<Record<Which, true>>>({});
  useEffect(() => { setStyle(block.style); setText(block.text); setTextAr(block.textAr ?? ""); }, [block]);

  const save = (patch: Partial<{ style: string; text: string; textAr: string; plainNames: string[] }> = {}) => {
    const next = { style, text, textAr, plainNames: block.plainNames, ...patch };
    const same = next.style === block.style && next.text === block.text && (next.textAr || null) === (block.textAr || null) && next.plainNames.join("|") === block.plainNames.join("|");
    if (same) return;
    onSave({ id: block.id, pageId: block.pageId, style: next.style, text: next.text, textAr: next.textAr || null, plainNames: next.plainNames });
  };
  const problems = useMemo(() => [...tokenProblems(text, rules.tags, rules), ...tokenProblems(textAr, rules.tags, rules)], [text, textAr, rules]);
  const hits = useMemo(() => { const named = renamable(characters); return { text: findNames(text, named, block.plainNames), textAr: findNames(textAr, named, block.plainNames) }; }, [text, textAr, characters, block.plainNames]);

  const insert = (token: string) => {
    const which = target.current, el = which === "text" ? area.current : areaAr.current;
    const value = which === "text" ? text : textAr;
    const [at, end] = touched.current[which] && el ? [el.selectionStart, el.selectionEnd] : [value.length, value.length];
    const next = value.slice(0, at) + token + value.slice(end);
    (which === "text" ? setText : setTextAr)(next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + token.length, at + token.length); });
  };
  const makeToken = (which: Which, h: NameHit) => {
    const next = tokeniseHit(which === "text" ? text : textAr, h);
    (which === "text" ? setText : setTextAr)(next);
    save({ [which]: next });
    refocus(which);
  };
  const leavePlain = (which: Which, name: string) => { save({ plainNames: [...block.plainNames, name] }); refocus(which); };
  // The button just pressed goes away with the name it was for; keep the focus in this block, on its field.
  const refocus = (which: Which) => requestAnimationFrame(() => (which === "text" ? area : areaAr).current?.focus());

  return (
    <div className="grid gap-2 rounded-xl border border-line bg-canvas p-3" onFocus={() => setFocused(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { setFocused(false); save(); } }}>
      <div className="flex items-end gap-2">
        <Field label="Style" className="w-40">
          <select className={cn(fieldCls, "font-normal")} value={style} onChange={(e) => { setStyle(e.target.value); save({ style: e.target.value }); }}>
            {styles.map((s) => <option key={s}>{s}</option>)}
            {!styles.includes(style) && <option value={style}>{style} (not in Settings)</option>}
          </select>
        </Field>
        <span className="flex-1" />
        {armed ? (
          <span className="flex gap-1" role="alert"><Button size="sm" variant="danger" onClick={onDelete}>Delete</Button><Button size="sm" variant="ghost" onClick={() => setArmed(false)}>Keep</Button></span>
        ) : <IconButton icon={Trash2} label="Delete this text" onClick={() => setArmed(true)} className="hover:!text-bad" />}
      </div>
      {block.look && (
        // The look kept from the designer's PDF: it sets this text instead of its style (the style still says how far it may shrink).
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-mute">
          <span className="size-3 shrink-0 rounded-full border border-line" style={{ background: block.look.color }} aria-hidden />
          <span>From the PDF: <span className="font-mono">{block.look.fontName ?? "its font"} · {block.look.sizePt} pt{block.look.glowPt ? ` · glow ${block.look.glowPt} pt` : ""}</span></span>
          {!block.look.font && <span className="inline-flex items-center gap-1 text-warn"><AlertTriangle className="size-3.5" aria-hidden />Font not uploaded</span>}
          <button type="button" className="inline-flex min-h-9 items-center gap-1 font-medium text-ink underline-offset-2 hover:underline pointer-coarse:min-h-11"
            onClick={() => onSave({ id: block.id, pageId: block.pageId, style, text, textAr: textAr || null, look: null })}><Undo2 className="size-3.5" aria-hidden />Use the style instead</button>
        </p>
      )}
      <Field label="Text">
        <textarea ref={area} value={text} onFocus={() => { target.current = "text"; touched.current.text = true; }} onChange={(e) => setText(e.target.value)} rows={Math.min(8, Math.max(2, Math.ceil(text.length / 80)))} placeholder={characters[0] ? `{${characters[0].tag}} was a happy {${characters[0].tag}:boy|girl} who loved football.` : "Once upon a time…"} className={cn(fieldCls, "h-auto resize-y py-2 font-normal")} />
      </Field>
      <NameHits hits={hits.text} text={text} onToken={(h) => makeToken("text", h)} onLeave={(n) => leavePlain("text", n)} />

      {focused && characters.length > 0 && <TokenPicker characters={characters} onInsert={insert} />}
      {text.trim() && <p className="text-sm"><span className="text-xs font-medium text-mute">Reads: </span>{renderTokens(text, slots)}</p>}

      <details className="text-sm" open={arOpen} onToggle={(e) => setArOpen(e.currentTarget.open)}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center text-xs font-medium text-mute md:pointer-fine:min-h-8">{textAr ? "Arabic version" : "Add an Arabic version"}</summary>
        <Field label="Arabic text" className="mt-1">
          <textarea ref={areaAr} dir="rtl" lang="ar" value={textAr} onFocus={() => { target.current = "textAr"; touched.current.textAr = true; }} onChange={(e) => setTextAr(e.target.value)} rows={2} className={cn(fieldCls, "h-auto w-full resize-y py-2 font-normal")} />
        </Field>
        <NameHits hits={hits.textAr} text={textAr} rtl onToken={(h) => makeToken("textAr", h)} onLeave={(n) => leavePlain("textAr", n)} />
        {textAr.trim() && <p dir="rtl" lang="ar" className="mt-1">{renderTokens(textAr, slots)}</p>}
      </details>

      {block.plainNames.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-mute">
          Left as plain words here: {block.plainNames.join(", ")}
          <button type="button" className="inline-flex min-h-9 items-center gap-1 font-medium text-ink underline-offset-2 hover:underline pointer-coarse:min-h-11" onClick={() => save({ plainNames: [] })}><Undo2 className="size-3.5" aria-hidden />Check them again</button>
        </p>
      )}
      {problems.map((p, i) => <p key={i} className="flex items-center gap-1.5 text-sm text-bad"><AlertTriangle className="size-4 shrink-0" aria-hidden />{p.message}</p>)}
      {focused && <p className="text-xs text-mute">Saves when you leave this block. <Kbd>{`{${characters[0]?.tag ?? "hero"}}'s`}</Kbd> works for the possessive.</p>}
    </div>
  );
}

/** Each plain-words name with a little of the text around it, to decide: the character, or someone else. */
function NameHits({ hits, text, rtl, onToken, onLeave }: { hits: NameHit[]; text: string; rtl?: boolean; onToken: (h: NameHit) => void; onLeave: (name: string) => void }) {
  if (!hits.length) return null;
  // One at a time: the positions after the first change once it becomes a token.
  const h = hits[0]!;
  const before = text.slice(Math.max(0, h.start - 30), h.start), after = text.slice(h.end, h.end + 30);
  return (
    <div className="grid gap-2 rounded-lg border-l-2 border-warn bg-warn/5 py-2 pl-3 pr-2 text-sm" role="group" aria-label={`${h.word} written as plain words`}>
      <p dir={rtl ? "rtl" : undefined}>
        <span className="text-mute">{h.start > 30 ? "…" : ""}{before}</span><mark className="rounded bg-warn/25 px-0.5 font-medium text-ink">{h.word}</mark><span className="text-mute">{after}{h.end + 30 < text.length ? "…" : ""}</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => onToken(h)}>Make it <code className="font-mono">{h.token}</code></Button>
        <Button size="sm" variant="ghost" onClick={() => onLeave(h.name)}>Someone else, leave it</Button>
        {hits.length > 1 && <span className="text-xs text-mute">{hits.length - 1} more in this text</span>}
      </div>
    </div>
  );
}

/** The tokens, grouped by character and named by what they read as. A gendered word is written in two small fields. */
function TokenPicker({ characters, onInsert }: { characters: TextCharacter[]; onInsert: (token: string) => void }) {
  const [word, setWord] = useState<string | null>(null);
  const [boy, setBoy] = useState("");
  const [girl, setGirl] = useState("");
  const chip = "inline-flex min-h-9 items-center rounded-md border border-line bg-surface px-2 text-xs hover:bg-soft pointer-coarse:min-h-11";
  return (
    <div className="grid gap-2" aria-label="Insert a token" role="group">
      {characters.map((c) => (
        <div key={c.id} className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 w-20 truncate text-xs font-medium" title={c.name}>{c.name}</span>
            {tokenChoices(c.tag).map((t) => (
              <button key={t.token} type="button" title={t.token} onMouseDown={(e) => e.preventDefault()} onClick={() => onInsert(t.token)} className={chip}>{t.label}</button>
            ))}
            <button type="button" aria-expanded={word === c.id} onMouseDown={(e) => e.preventDefault()} onClick={() => { setWord(word === c.id ? null : c.id); setBoy(""); setGirl(""); }} className={cn(chip, "border-dashed")}>Boy | girl word</button>
          </div>
          {word === c.id && (
            <div className="flex flex-wrap items-end gap-2 pl-0 sm:pl-[5.25rem]">
              {c.allowedGenders.includes("boy") && <Field label={`For a boy`}><input autoFocus value={boy} onChange={(e) => setBoy(e.target.value)} placeholder="son" className={cn(fieldCls, "w-32 font-normal")} /></Field>}
              {c.allowedGenders.includes("girl") && <Field label={`For a girl`}><input autoFocus={!c.allowedGenders.includes("boy")} value={girl} onChange={(e) => setGirl(e.target.value)} placeholder="daughter" className={cn(fieldCls, "w-32 font-normal")} /></Field>}
              <Button size="sm" variant="secondary" disabled={!boy.trim() && !girl.trim()} onClick={() => { onInsert(genderedToken(c.tag, boy.trim(), girl.trim())); setWord(null); }}>Insert</Button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
