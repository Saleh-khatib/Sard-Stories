"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

/**
 * The story being worked on lives in the URL (?story=<id>), so every workflow screen, a reload and a shared link
 * agree on it. The last one used is remembered on this computer for links that carry no story.
 */
const PARAM = "story";
const LAST = "sard-last-story";
const CHANGED = "sard:story-changed";

export function rememberStory(id: string) {
  try { localStorage.setItem(LAST, id); } catch { /* storage unavailable */ }
}
function lastStory(): string | null {
  try { return localStorage.getItem(LAST); } catch { return null; }
}

/** The current story id, chosen from the URL, then the last one used, then the first story. */
export function useStoryId(ids: string[] | null): [string | null, (id: string) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const fromUrl = params.get(PARAM);
  const [fallback, setFallback] = useState<string | null>(null);

  useEffect(() => {
    if (!ids) return;
    const last = lastStory();
    setFallback(last && ids.includes(last) ? last : ids[0] ?? null);
  }, [ids]);

  const id = fromUrl && (!ids || ids.includes(fromUrl)) ? fromUrl : fallback;
  useEffect(() => { if (id) rememberStory(id); }, [id]);

  const set = useCallback((next: string) => {
    rememberStory(next);
    const q = new URLSearchParams(params.toString());
    q.set(PARAM, next);
    router.replace(`${path}?${q.toString()}`, { scroll: false });
  }, [params, path, router]);

  return [id, set];
}

/** A workflow link that keeps the current story. */
export function storyHref(path: string, storyId: string | null) {
  return storyId ? `${path}?${PARAM}=${encodeURIComponent(storyId)}` : path;
}

/** Tell the story bar that tags, scenes or stories changed, so its progress refreshes. */
export function notifyStoryChanged() {
  window.dispatchEvent(new Event(CHANGED));
}

export function useOnStoryChanged(cb: () => void) {
  useEffect(() => {
    window.addEventListener(CHANGED, cb);
    window.addEventListener("focus", cb);
    return () => { window.removeEventListener(CHANGED, cb); window.removeEventListener("focus", cb); };
  }, [cb]);
}
