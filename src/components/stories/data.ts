"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StoryEvent } from "@/stories/events";
import type { TextStyle } from "@/settings/schema";
import type { Attention, LibraryQuery, LibraryRow, Preview, StoryOrder } from "@/stories/library";
import type { Comparison } from "@/stories/compare";
import type { PageMapping, Problem } from "@/stories/validate";
import type { VersionSummary } from "@/stories/versions";
import { api } from "../cast/data";
import { notifyStoryChanged } from "../story-context";

export type { Attention, Comparison, LibraryRow, Preview, StoryEvent, StoryOrder, VersionSummary };
/** A preview with the text styles in use now, to set its text in. */
export type BookPreview = Preview & { styles: TextStyle[] };
export type Stats = { stories: number; drafts: number; published: number; archived: number; orders: number };

export const libKeys = {
  library: (q: LibraryQuery) => ["library", q] as const,
  all: ["library"] as const,
  activity: ["activity"] as const,
  events: (id: string) => ["story-events", id] as const,
  versions: (id: string) => ["story-versions", id] as const,
  orders: (id: string) => ["story-orders", id] as const,
  preview: (id: string, v: number | "working" | "live") => ["story-preview", id, v] as const,
  check: (id: string) => ["story-check", id] as const,
  compare: (id: string, a: number | "working", b: number | "working") => ["story-compare", id, a, b] as const,
};

export function useLibrary(q: LibraryQuery) {
  const p = new URLSearchParams();
  if (q.status) p.set("status", q.status);
  if (q.search) p.set("q", q.search);
  if (q.artStyle) p.set("artStyle", q.artStyle);
  if (q.language) p.set("language", q.language);
  if (q.age !== undefined) p.set("age", String(q.age));
  if (q.sort) p.set("sort", q.sort);
  return useQuery({ queryKey: libKeys.library(q), queryFn: () => api<{ stories: LibraryRow[]; stats: Stats; needsAttention: Attention[] }>(`/api/library?${p}`), placeholderData: keepPreviousData });
}

export const useActivity = () => useQuery({ queryKey: libKeys.activity, queryFn: () => api<{ events: StoryEvent[] }>("/api/activity?limit=12").then((r) => r.events) });
export const useEvents = (id: string) => useQuery({ queryKey: libKeys.events(id), queryFn: () => api<{ events: StoryEvent[] }>(`/api/stories/${id}/events`).then((r) => r.events) });
export const useVersions = (id: string) => useQuery({ queryKey: libKeys.versions(id), queryFn: () => api<{ versions: VersionSummary[] }>(`/api/stories/${id}/versions`).then((r) => r.versions) });
export const useStoryOrders = (id: string) => useQuery({ queryKey: libKeys.orders(id), queryFn: () => api<{ orders: StoryOrder[] }>(`/api/stories/${id}/orders`).then((r) => r.orders) });
export const usePreview = (id: string, v: number | "working" | "live") =>
  useQuery({ queryKey: libKeys.preview(id, v), queryFn: () => api<BookPreview>(`/api/stories/${id}/preview${v === "live" ? "" : `?version=${v}`}`), enabled: !!id });
/** What changed between two versions (or a version and the draft). Two published versions are kept a minute (version folders never change); the draft is read fresh. */
export const useCompare = (id: string, a: number | "working" | null, b: number | "working" | null) =>
  useQuery({ queryKey: libKeys.compare(id, a ?? 0, b ?? 0), queryFn: () => api<Comparison>(`/api/stories/${id}/compare?a=${a}&b=${b}`), enabled: !!id && a != null && b != null && a !== b, staleTime: a === "working" || b === "working" ? 0 : 60_000, placeholderData: keepPreviousData });
export const useCheck = (id: string) => useQuery({ queryKey: libKeys.check(id), queryFn: () => api<{ ok: boolean; problems: Problem[]; warnings: string[]; pages: PageMapping[] }>(`/api/stories/${id}/check`) });

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Story actions from the Library and the Story Detail page. Each refreshes the Library, the feed and the story's own lists. */
export function useStoryActions() {
  const qc = useQueryClient();
  const done = (id?: string) => {
    void qc.invalidateQueries({ queryKey: libKeys.all });
    void qc.invalidateQueries({ queryKey: libKeys.activity });
    if (id) for (const k of [libKeys.events(id), libKeys.versions(id), libKeys.check(id), libKeys.orders(id), ["story-draft", id], ["story-compare", id]]) void qc.invalidateQueries({ queryKey: k });
    notifyStoryChanged();
  };
  return {
    duplicate: useMutation({ mutationFn: (id: string) => api<{ story: { id: string; name: string } }>(`/api/stories/${id}/duplicate`, json({})).then((r) => r.story), onSettled: (_r, _e, id) => done(id) }),
    archive: useMutation({ mutationFn: (id: string) => api(`/api/stories/${id}/archive`, { method: "POST" }), onSettled: (_r, _e, id) => done(id) }),
    unarchive: useMutation({ mutationFn: (id: string) => api(`/api/stories/${id}/archive`, { method: "DELETE" }), onSettled: (_r, _e, id) => done(id) }),
    remove: useMutation({ mutationFn: (id: string) => api(`/api/stories/${id}`, { method: "DELETE" }), onSettled: () => done() }),
    restore: useMutation({ mutationFn: ({ id, version }: { id: string; version: number }) => api<{ draftVersion: number; autosave: string | null }>(`/api/stories/${id}/restore`, json({ version })), onSettled: (_r, _e, v) => done(v.id) }),
  };
}

const RTF = typeof Intl !== "undefined" ? new Intl.RelativeTimeFormat("en", { numeric: "auto" }) : null;
/** "2 hours ago", "yesterday". */
export function ago(iso: string, now = Date.now()): string {
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [["second", 60], ["minute", 60], ["hour", 24], ["day", 7], ["week", 4.35], ["month", 12], ["year", Infinity]];
  let v = s;
  for (const [unit, size] of steps) {
    if (Math.abs(v) < size) return RTF ? RTF.format(Math.round(v), unit) : `${Math.abs(Math.round(v))} ${unit}s ago`;
    v /= size;
  }
  return iso;
}
