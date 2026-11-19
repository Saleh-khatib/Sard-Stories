"use client";

import { BookOpen, ChevronLeft, Loader2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { slide, tween } from "@/lib/motion";
import { StorySettingsSchema, type StorySettings } from "@/stories/schema";
import { fill, neighbours, progress, stepOrFirst } from "@/wizard/engine";
import { answersOf, type StoryAnswers } from "@/wizard/story-answers";
import { STORY_STEPS } from "@/wizard/story-steps";
import type { Step } from "@/wizard/types";
import { Button, IconButton, cn } from "../ui";
import { useDraft, useStoryOptions, useWizardActions, type DraftView, type StoryOptions } from "./data";
import { ChoiceStep, NameStep, PreviewStep, ReviewStep } from "./steps";
import { PagesStep } from "./PagesStep";
import { TextsStep } from "./TextsStep";
import { MappingStep } from "./MappingStep";
import { PageFlipper } from "../stories/PageFlipper";
import { usePreview } from "../stories/data";

// Where the last step was, so the next one slides in from the right side and the bar grows from where it was.
let lastIndex = -1;
let lastPct = 0;

export type StepProps = {
  step: Step;
  draft: DraftView | null;
  answers: StoryAnswers;
  options: StoryOptions | undefined;
  actions: ReturnType<typeof useWizardActions>;
  /** Save what this step changed (settings, name) and go on to the next step. */
  advance: (patch?: { name?: string; settings?: StorySettings }) => Promise<void>;
  /** Open another step (the review's Edit links). */
  go: (stepId: string) => void;
  setError: (msg: string | null) => void;
  /** Open the page-turning preview of the book as it stands. */
  openBook: () => void;
};

export function Wizard({ storyId, stepId }: { storyId: string | null; stepId: string }) {
  const router = useRouter();
  const draft = useDraft(storyId);
  const options = useStoryOptions();
  const actions = useWizardActions(storyId);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The book as it stands, from any step.
  const [book, setBook] = useState(false);
  const flip = usePreview(book && storyId ? storyId : "", "working");

  const settings = draft.data?.story.settings ?? StorySettingsSchema.parse({});
  const answers = useMemo(() => answersOf(draft.data?.story.name ?? "", settings), [draft.data, settings]);
  const step = stepOrFirst(STORY_STEPS, answers, stepId);
  const nb = neighbours(STORY_STEPS, answers, step.id);
  const prog = progress(STORY_STEPS, answers, step.id);
  const dir: -1 | 0 | 1 = lastIndex < 0 || lastIndex === nb.index ? 0 : nb.index > lastIndex ? 1 : -1;
  const fromPct = useRef(lastPct);
  useEffect(() => { lastIndex = nb.index; lastPct = prog.pct; }, [nb.index, prog.pct]);

  const go = (id: string, target = storyId) => router.push(target ? `/stories/${target}/edit/${id}` : "/stories/new");

  const advance = async (patch?: { name?: string; settings?: StorySettings }) => {
    setError(null);
    setSaving(true);
    try {
      if (!storyId) {
        // The first answer makes the draft; the rest of the wizard works on it.
        const s = await actions.create.mutateAsync(patch?.name ?? "");
        go(nb.next!.id, s.id);
        return;
      }
      await actions.patch.mutateAsync({ ...patch, step: nb.next?.id ?? step.id, stepLabel: step.label.toLowerCase() });
      if (nb.next) go(nb.next.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  const skip = async () => {
    if (!storyId || !nb.next) return;
    await actions.patch.mutateAsync({ step: nb.next.id, stepLabel: `${step.label.toLowerCase()} (skipped)` }).catch(() => {});
    go(nb.next.id);
  };

  const props: StepProps = { step, draft: draft.data ?? null, answers, options: options.data, actions, advance, go, setError, openBook: () => setBook(true) };
  const loading = (storyId && !draft.data) || !options.data;
  const body: ReactNode = loading ? <p className="flex items-center justify-center gap-2 py-20 text-mute"><Loader2 className="size-5 animate-spin" aria-hidden />Loading…</p>
    : step.type === "text" ? <NameStep {...props} saving={saving} />
    : step.type === "pages" ? <PagesStep {...props} />
    : step.type === "choice" ? <ChoiceStep {...props} saving={saving} />
    : step.type === "workspace" ? <MappingStep {...props} />
    : step.type === "texts" ? <TextsStep {...props} />
    : step.type === "review" ? <ReviewStep {...props} />
    : <PreviewStep {...props} />;
  const full = step.layout === "fullscreen";

  return (
    <div className="fixed inset-0 z-[45] flex flex-col bg-canvas">
      <header className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] gap-3 border-b border-line px-3 py-2 sm:px-5">
        <div>{nb.prev && <Button variant="ghost" icon={ChevronLeft} onClick={() => go(nb.prev!.id)}>Back</Button>}</div>
        <div className="grid gap-1.5">
          <p className="text-center text-sm"><span className="font-medium tabular-nums">{prog.text}</span><span className="hidden text-mute sm:inline"> · {step.label}</span></p>
          <div className="h-1.5 overflow-hidden rounded-full bg-soft" role="progressbar" aria-label="Wizard progress" aria-valuenow={prog.n} aria-valuemin={1} aria-valuemax={prog.total}>
            <motion.div className="h-full rounded-full bg-brand" initial={{ width: `${fromPct.current}%` }} animate={{ width: `${prog.pct}%` }} transition={tween("slow")} />
          </div>
        </div>
        <div className="flex items-center justify-end gap-1">
          {storyId && (
            <Button variant="ghost" icon={BookOpen} disabled={!draft.data?.pages.length} onClick={() => setBook(true)} title="See the book as it will print">
              <span className="max-sm:sr-only">Preview</span>
            </Button>
          )}
          {step.skippable && storyId && <Button variant="ghost" onClick={() => void skip()}>Skip</Button>}
          <IconButton icon={X} label="Save and leave the wizard" onClick={() => router.push(storyId ? `/stories/${storyId}` : "/stories")} />
        </div>
      </header>

      <main id="main" tabIndex={-1} className={cn("min-h-0 flex-1 outline-none", full ? "flex flex-col" : "overflow-y-auto")}>
        <motion.div key={step.id} variants={slide(dir)} initial={dir === 0 ? false : "hidden"} animate="show" className={cn(full ? "flex min-h-0 flex-1 flex-col" : "mx-auto w-full max-w-3xl px-4 pb-16 pt-8 sm:pt-12")}>
          {!full && (
            <div className="mb-8 text-center">
              <h1 className="text-3xl font-semibold sm:text-4xl">{fill(step.title, answers)}</h1>
              {step.subtitle && <p className="mx-auto mt-2 max-w-xl text-mute">{fill(step.subtitle, answers)}</p>}
            </div>
          )}
          {error && <p role="alert" className="mx-auto mb-4 max-w-xl text-center text-sm font-medium text-bad">{error}</p>}
          {body}
        </motion.div>
      </main>
      <AnimatePresence>
        {book && <PageFlipper key="book" preview={flip.data} loading={flip.isPending} title={draft.data?.story.name ?? "Story"} onClose={() => setBook(false)} />}
      </AnimatePresence>
    </div>
  );
}
