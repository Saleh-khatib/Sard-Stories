"use client";

import { CheckCircle2, Circle, type LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { SPRING } from "@/lib/motion";
import { keys, useStories } from "./cast/data";
import { pageStatus, sceneKeys, useStoryPages } from "./scenes/data";
import { storyHref, useOnStoryChanged, useStoryId } from "./story-context";
import { cn, fieldCls } from "./ui";

type Step = { key: string; label: string; detail: string; done: boolean; href: string; current: boolean };

/**
 * The story being worked on and how far along the pipeline it is. It stays mounted while moving between
 * workflow screens, so its progress carries across. Orders, sheets and the PDF join it in M4 and M5.
 */
export function StoryBar() {
  const path = usePathname();
  // Shared with the screens through the query cache, so nothing is fetched twice.
  const qc = useQueryClient();
  const storiesQ = useStories();
  const stories = storiesQ.data ?? (storiesQ.isError ? [] : null);
  const ids = useMemo(() => stories?.map((s) => s.id) ?? null, [stories]);
  const [storyId, setStoryId] = useStoryId(ids);
  // The story's pages: how many with tagged characters already have their masks.
  const pages = useStoryPages(storyId).data ?? [];
  useOnStoryChanged(useCallback(() => {
    void qc.invalidateQueries({ queryKey: keys.stories });
    void qc.invalidateQueries({ queryKey: sceneKeys.pages(storyId) });
  }, [qc, storyId]));
  const story = stories?.find((s) => s.id === storyId) ?? null;

  const steps: Step[] = useMemo(() => {
    const onCast = path.startsWith("/cast"), onScenes = path.startsWith("/tag");
    const cast = storyHref("/cast", storyId), tag = storyHref("/tag", storyId);
    const sorted = story ? story.tagged + story.ignored : 0;
    const needed = pages.filter((p) => pageStatus(p) !== "none");
    const masked = needed.filter((p) => pageStatus(p) === "done").length;
    return [
      { key: "import", label: "Import", detail: story ? `${story.pages} pages` : "No story yet", done: !!story && story.pages > 0, href: cast, current: false },
      { key: "detect", label: "Detect", detail: story?.detected ? `${story.heads} heads` : "Not run", done: !!story?.detected, href: cast, current: false },
      { key: "cast", label: "Cast", detail: story?.detected ? `${sorted} of ${story.heads} sorted` : "After detect", done: !!story && story.heads > 0 && sorted === story.heads, href: cast, current: onCast },
      { key: "scenes", label: "Scenes", detail: needed.length ? `${masked} of ${needed.length} pages masked` : "After Cast", done: needed.length > 0 && masked === needed.length, href: tag, current: onScenes },
    ];
  }, [path, story, storyId, pages]);

  return (
    <div className="mb-6 flex flex-col gap-3 border-b border-line pb-4 lg:flex-row lg:items-end lg:gap-6">
      <label className="grid gap-1.5 text-sm font-medium lg:w-72 lg:shrink-0">
        Story
        <select className={cn(fieldCls, "w-full")} value={storyId ?? ""} onChange={(e) => e.target.value && setStoryId(e.target.value)} disabled={!stories?.length}>
          {!stories && <option value="">Loading…</option>}
          {stories && !stories.length && <option value="">No stories yet</option>}
          {stories?.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.pages} pages)</option>)}
        </select>
      </label>

      <nav aria-label="Story progress" className="min-w-0 flex-1">
        <ol className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s.key}>
              <StepLink step={s} n={i + 1} icon={s.done ? CheckCircle2 : Circle} />
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}

function StepLink({ step, n, icon: Icon }: { step: Step; n: number; icon: LucideIcon }) {
  return (
    <Link href={step.href} aria-current={step.current ? "step" : undefined} className={cn("relative flex min-h-14 items-center gap-2.5 rounded-xl px-3 py-2 transition-colors", step.current ? "text-ink" : "text-mute hover:bg-soft/60 hover:text-ink")}>
      {step.current && (
        <motion.span layoutId="story-step" className="absolute inset-0 rounded-xl bg-soft ring-1 ring-inset ring-ink/25" transition={SPRING.snappy} aria-hidden>
          <span className="absolute inset-x-3 bottom-1 h-0.5 rounded-full bg-brand" />
        </motion.span>
      )}
      <Icon className={cn("relative size-5 shrink-0", step.done ? "text-ok" : "text-mute")} aria-hidden />
      <span className="relative min-w-0 leading-tight">
        <span className="block text-sm font-medium text-ink">{n}. {step.label}</span>
        <span className="block truncate text-xs tabular-nums text-mute">{step.detail}<span className="sr-only">{step.done ? ", done" : ", not done"}</span></span>
      </span>
    </Link>
  );
}
