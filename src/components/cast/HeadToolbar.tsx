"use client";

import { Check, EyeOff, Image as ImageIcon, MessageSquare, Sparkles, Tag, Undo2, Wand2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { fadeScale } from "@/lib/motion";
import { Button, Field, Kbd, Segmented, cn, fieldCls } from "../ui";
import type { Filter } from "./model";

type Props = {
  filter: Filter;
  setFilter: (f: Filter) => void;
  counts: Record<Filter, number>;
  selected: number;
  targetName: string | null;
  targetKey: number | null;
  suggestedShown: number;
  canMatch: boolean;
  busy: string | null;
  commentOpen: boolean;
  setCommentOpen: (v: boolean) => void;
  onTag: () => void;
  onIgnore: () => void;
  onUntag: () => void;
  onComment: (text: string) => void;
  onPeek: () => void;
  onDeselect: () => void;
  onFind: () => void;
  onTune: () => void;
  onConfirm: () => void;
};

/**
 * One bar above the heads. With nothing selected it offers matching; with a selection it offers what to do with it.
 * Exactly one primary action shows at a time.
 */
export function HeadToolbar(p: Props) {
  const has = p.selected > 0;
  return (
    // On a phone it only sticks while heads are selected, so it does not take a third of a small screen for nothing.
    <div className={cn("top-0 z-20 -mx-1 mb-4 border-b border-line bg-canvas px-1 py-3 sm:sticky", has && "sticky")}>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented id="cast-filter" label="Show heads" value={p.filter} onChange={p.setFilter} options={[
          { value: "todo", label: `To do ${p.counts.todo}` }, { value: "suggested", label: `Suggested ${p.counts.suggested}` },
          { value: "tagged", label: `Tagged ${p.counts.tagged}` }, { value: "ignored", label: `Ignored ${p.counts.ignored}` }, { value: "all", label: `All ${p.counts.all}` }]} />

        <div className="ml-auto flex flex-wrap items-center gap-2" aria-live="polite">
          {has ? (
            <>
              <span className="px-1 text-sm font-medium tabular-nums">{p.selected} selected</span>
              <Button size="sm" icon={Tag} disabled={!p.targetName} onClick={p.onTag} title={p.targetName ? undefined : "Pick a character on the left first"}>
                {p.targetName ? <>Tag as {p.targetName}{p.targetKey && <Kbd>{p.targetKey}</Kbd>}</> : "Pick a character"}
              </Button>
              <Button size="sm" variant="secondary" icon={EyeOff} onClick={p.onIgnore}>Ignore <Kbd>I</Kbd></Button>
              <Button size="sm" variant="ghost" icon={Undo2} onClick={p.onUntag}>Untag <Kbd>U</Kbd></Button>
              <Button size="sm" variant="ghost" icon={MessageSquare} onClick={() => p.setCommentOpen(!p.commentOpen)} aria-expanded={p.commentOpen}>Comment <Kbd>C</Kbd></Button>
              {p.selected === 1 && <Button size="sm" variant="ghost" icon={ImageIcon} onClick={p.onPeek}>On page <Kbd>P</Kbd></Button>}
              <Button size="sm" variant="ghost" icon={X} onClick={p.onDeselect} aria-label="Deselect all (Esc)" />
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" icon={Wand2} loading={p.busy === "suggest"} disabled={!p.canMatch || !!p.busy} onClick={p.onFind} title={p.canMatch ? "Match untagged heads to your tags" : "Tag a few heads first"}>Find matches</Button>
              <Button size="sm" variant="ghost" icon={Sparkles} loading={p.busy === "tune"} disabled={!p.canMatch || !!p.busy} onClick={p.onTune} title={p.canMatch ? "Learn from your tags, then match again" : "Tag a few heads first"}>Tune matching</Button>
              {p.suggestedShown > 0 && <Button size="sm" icon={Check} loading={p.busy === "confirm"} onClick={p.onConfirm}>Confirm {p.suggestedShown} suggestions</Button>}
            </>
          )}
        </div>
      </div>

      <AnimatePresence>
        {has && p.commentOpen && <CommentBox count={p.selected} onSave={p.onComment} onClose={() => p.setCommentOpen(false)} />}
      </AnimatePresence>
      {!has && <p className="mt-2 text-xs text-mute pointer-coarse:hidden">Click heads to select them (Shift for a range, <Kbd>⌘</Kbd><Kbd>A</Kbd> for all shown), then press a character&apos;s number to tag them.</p>}
    </div>
  );
}

function CommentBox({ count, onSave, onClose }: { count: number; onSave: (t: string) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <motion.form variants={fadeScale} initial="hidden" animate="show" exit="exit" className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); onSave(text); onClose(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <Field label={`Comment on ${count} ${count === 1 ? "head" : "heads"}`} hint="Passed to image generation. Save it empty to remove comments." className="min-w-0 flex-1">
        <input ref={ref} className={cn(fieldCls, "min-w-0 font-normal")} value={text} onChange={(e) => setText(e.target.value)} placeholder="For example: hat covers the hair" />
      </Field>
      <Button type="submit" variant="secondary" size="sm">{text.trim() ? "Save comment" : "Remove comments"}</Button>
      <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
    </motion.form>
  );
}
