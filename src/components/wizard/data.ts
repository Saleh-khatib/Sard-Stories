"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TextStyle } from "@/settings/schema";
import type { Layout } from "@/stories/book";
import type { DraftView } from "@/stories/library";
import { StorySettingsSchema, type StorySettings } from "@/stories/schema";
import { applyAnswer } from "@/wizard/story-answers";
import { api } from "../cast/data";
import { libKeys } from "../stories/data";
import { notifyStoryChanged } from "../story-context";

export type { DraftView };
export type StoryOptions = { artStyles: string[]; ageRanges: string[]; languages: string[]; rtlLanguages: string[]; tags: string[]; accentColors: string[]; textStyles: TextStyle[]; pageSizes: string[]; shapeTolerance: number; longestName: string; textSafeMm: number };

/** What the Story text step can change on a character: its tag and its variables. */
export type CharacterPatch = Partial<{ tag: string; gender: "boy" | "girl" | null; allowedGenders: ("boy" | "girl")[]; nameMaxLength: number | null; personalise: "required" | "optional" | "never" | null }>;

export const draftKey = (id: string | null) => ["story-draft", id] as const;

export const useDraft = (id: string | null) =>
  useQuery({ queryKey: draftKey(id), queryFn: () => api<DraftView>(`/api/stories/${id}/draft`), enabled: !!id });

export const useStoryOptions = () =>
  useQuery({
    queryKey: ["settings", "stories"], staleTime: 60_000,
    queryFn: () => api<{ settings: { stories: Omit<StoryOptions, "textStyles">; text: { styles: TextStyle[] } } }>("/api/settings").then((r) => ({ ...r.settings.stories, textStyles: r.settings.text.styles })),
  });

const send = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Every wizard edit saves at once, then refreshes the draft, its publish check and the Library. */
export function useWizardActions(id: string | null) {
  const qc = useQueryClient();
  const refresh = (storyId = id) => {
    void qc.invalidateQueries({ queryKey: draftKey(storyId) });
    if (storyId) {
      void qc.invalidateQueries({ queryKey: libKeys.check(storyId) });
      void qc.invalidateQueries({ queryKey: ["story-preview", storyId] });
    }
    void qc.invalidateQueries({ queryKey: libKeys.all });
    void qc.invalidateQueries({ queryKey: libKeys.activity });
    notifyStoryChanged();
  };
  const m = <A, R>(fn: (a: A) => Promise<R>) => useMutation({ mutationFn: fn, onSettled: () => refresh() });
  return {
    create: useMutation({ mutationFn: (name: string) => api<{ story: { id: string } }>("/api/stories", send("POST", { name })).then((r) => r.story), onSettled: (s) => refresh(s?.id ?? null) }),
    patch: m((b: { name?: string; settings?: StorySettings; step?: string; stepLabel?: string }) => api(`/api/stories/${id}`, send("PATCH", b))),
    addPages: m((files: File[]) => { const fd = new FormData(); files.forEach((f) => fd.append("pages", f)); return api<{ added: { id: string }[] }>(`/api/stories/${id}/pages`, { method: "POST", body: fd }); }),
    reorder: m((order: string[]) => api(`/api/stories/${id}/pages`, send("PATCH", { order }))),
    replacePage: m(({ pageId, file }: { pageId: string; file: File }) => { const fd = new FormData(); fd.set("image", file); return api<{ keptZones: boolean }>(`/api/stories/${id}/pages/${pageId}`, { method: "PUT", body: fd }); }),
    deletePage: m((pageId: string) => api(`/api/stories/${id}/pages/${pageId}`, { method: "DELETE" })),
    pageSize: m((size: { widthMm: number; heightMm: number }) => api(`/api/stories/${id}/book`, send("PUT", size))),
    layout: m(({ pageId, layout }: { pageId: string; layout: Layout }) => api(`/api/stories/${id}/pages/${pageId}`, send("PATCH", { layout }))),
    cover: m((patch: { spineMm?: number; coverFront?: "left" | "right" | null }) => api(`/api/stories/${id}/book`, send("PATCH", patch))),
    splitPage: m((pageId: string) => api<{ pages: string[] }>(`/api/stories/${id}/pages/${pageId}`, send("POST", { action: "split" }))),
    cropPage: m((pageId: string) => api<{ width: number; height: number; keptZones: boolean }>(`/api/stories/${id}/pages/${pageId}`, send("POST", { action: "crop" }))),
    noCharacters: m(({ pageId, value }: { pageId: string; value: boolean }) => api(`/api/stories/${id}/pages/${pageId}`, send("PATCH", { noCharacters: value }))),
    character: m(({ castId, body }: { castId: string; body: CharacterPatch }) => api(`/api/stories/${id}/cast/${castId}`, send("PATCH", body))),
    saveText: m((t: { id?: string; pageId: string; style: string; text: string; textAr?: string | null; plainNames?: string[]; box?: { x: number; y: number; w: number; h: number } | null; look?: null }) => api<{ text: { id: string } }>(`/api/stories/${id}/texts`, send("POST", t))),
    placeText: m(({ textId, box }: { textId: string; box: { x: number; y: number; w: number; h: number } | null }) => api(`/api/stories/${id}/texts`, send("PATCH", { textId, box }))),
    editTexts: m((edits: { id: string; from: string; text: string; plainNames: string[] }[]) => api<{ saved: number }>(`/api/stories/${id}/texts`, send("PUT", { edits }))),
    deleteText: m((textId: string) => api(`/api/stories/${id}/texts?textId=${encodeURIComponent(textId)}`, { method: "DELETE" })),
    publish: m((note: string) => api<{ version: number }>(`/api/stories/${id}/publish`, send("POST", { note: note.trim() || undefined }))),
    refresh,
  };
}

/** The settings with one more answer, ready to save. */
export const withAnswer = (draft: DraftView | null, options: StoryOptions | undefined, field: string, value: unknown) =>
  applyAnswer(draft?.story.settings ?? StorySettingsSchema.parse({}), field, value, options?.rtlLanguages ?? []);
