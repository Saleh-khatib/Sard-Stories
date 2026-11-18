"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { notifyStoryChanged } from "../story-context";

export type StoryRow = { id: string; name: string; detected: boolean; pages: number; heads: number; tagged: number; ignored: number };
export type Cast = { id: string; name: string; tag: string; parentId: string | null; ageYears: number | null; ageStage: string | null; notes: string | null; role?: "main" | "secondary" | null };
export type Head = { id: string; page: number; box: [number, number, number, number]; cropUrl: string; castId: string | null; suggestedCastId: string | null; suggestedScore: number | null; ignored: boolean; note: string | null };
export type Page = { id: string; number: number; width: number; height: number; url: string };
export type Detail = { story: { id: string; name: string; detected: boolean; tuned: boolean }; pages: Page[]; cast: Cast[]; heads: Head[] };
export type Job = { id: string; kind: "detect" | "tune"; state: "running" | "done" | "error"; done: number; total: number; label: string; result: Record<string, number> | null; error: string | null };

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `Request failed (${r.status})`);
  return j as T;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const keys = {
  stories: ["stories"] as const,
  story: (id: string | null) => ["story", id] as const,
  jobs: (id: string | null) => ["jobs", id] as const,
  sidecar: ["sidecar"] as const,
};

/** After any change: refresh this story, the story list and the story bar. */
function refreshAll(qc: QueryClient, storyId: string | null) {
  void qc.invalidateQueries({ queryKey: keys.story(storyId) });
  void qc.invalidateQueries({ queryKey: keys.stories });
  notifyStoryChanged();
}

export const useStories = () => useQuery({ queryKey: keys.stories, queryFn: () => api<{ stories: StoryRow[] }>("/api/stories").then((r) => r.stories) });

export const useStoryDetail = (storyId: string | null) =>
  useQuery({ queryKey: keys.story(storyId), queryFn: () => api<Detail>(`/api/stories/${storyId}`), enabled: !!storyId, placeholderData: (prev) => (prev?.story.id === storyId ? prev : undefined) });

/** The local masking service, checked again every 15 seconds so starting it is noticed without a reload. */
export const useSidecar = () => useQuery({ queryKey: keys.sidecar, queryFn: () => api<{ ok: boolean }>("/api/sidecar/status").then((r) => r.ok), refetchInterval: 15_000 });

/** The story's newest job, polled every second while it runs. */
export const useLatestJob = (storyId: string | null) =>
  useQuery({
    queryKey: keys.jobs(storyId),
    queryFn: () => api<{ jobs: Job[] }>(`/api/jobs?storyId=${encodeURIComponent(storyId ?? "")}`).then((r) => r.jobs[0] ?? null),
    enabled: !!storyId,
    refetchInterval: (q) => (q.state.data?.state === "running" ? 1000 : false),
  });

export function useStartJob(storyId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (kind: Job["kind"]) => api<{ job: Job }>(`/api/stories/${storyId}/${kind}?background=1`, { method: "POST" }).then((r) => r.job),
    onSuccess: (job) => qc.setQueryData(keys.jobs(storyId), job),
  });
}

type AssignBody = { castId?: string | null; ignored?: boolean; note?: string | null };

/** Tag, ignore, clear or comment on heads. The grid changes at once; a refused change is put back. */
export function useAssign(storyId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, body }: { ids: string[]; body: AssignBody }) => api(`/api/stories/${storyId}/heads`, json("PATCH", { headIds: ids, ...body })),
    onMutate: async ({ ids, body }) => {
      await qc.cancelQueries({ queryKey: keys.story(storyId) });
      const before = qc.getQueryData<Detail>(keys.story(storyId));
      if (before) {
        const set = new Set(ids);
        qc.setQueryData<Detail>(keys.story(storyId), {
          ...before,
          heads: before.heads.map((h) => {
            if (!set.has(h.id)) return h;
            // The same rules as assignHeads on the server.
            const next = { ...h };
            if (body.note !== undefined) next.note = body.note?.trim() || null;
            if (body.castId !== undefined || body.ignored !== undefined) { next.suggestedCastId = null; next.suggestedScore = null; }
            if (body.ignored !== undefined) next.ignored = body.ignored;
            if (body.castId !== undefined) { next.castId = body.castId; if (body.castId) next.ignored = false; }
            return next;
          }),
        });
      }
      return { before };
    },
    onError: (_e, _v, ctx) => { if (ctx?.before) qc.setQueryData(keys.story(storyId), ctx.before); },
    onSettled: () => refreshAll(qc, storyId),
  });
}

/** Confirm every suggestion among the given heads, one request per character. */
export function useConfirmSuggestions(storyId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (heads: Head[]) => {
      const byCast = new Map<string, string[]>();
      for (const h of heads) if (!h.castId && !h.ignored && h.suggestedCastId) byCast.set(h.suggestedCastId, [...(byCast.get(h.suggestedCastId) ?? []), h.id]);
      for (const [castId, ids] of byCast) await api(`/api/stories/${storyId}/heads`, json("PATCH", { headIds: ids, castId }));
      return [...byCast.values()].reduce((a, b) => a + b.length, 0);
    },
    onSettled: () => refreshAll(qc, storyId),
  });
}

export function useSuggest(storyId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ suggested: number; unassigned: number }>(`/api/stories/${storyId}/suggest`, { method: "POST" }),
    onSettled: () => refreshAll(qc, storyId),
  });
}

export function useCastEdits(storyId: string | null) {
  const qc = useQueryClient();
  const done = () => refreshAll(qc, storyId);
  return {
    add: useMutation({ mutationFn: (body: { name: string; parentId?: string; ageYears?: number; role?: "main" | "secondary" }) => api<{ cast: Cast }>(`/api/stories/${storyId}/cast`, json("POST", body)).then((r) => r.cast), onSettled: done }),
    patch: useMutation({ mutationFn: ({ id, body }: { id: string; body: Partial<Pick<Cast, "name" | "tag" | "notes" | "ageYears" | "role">> }) => api(`/api/stories/${storyId}/cast/${id}`, json("PATCH", body)), onSettled: done }),
    remove: useMutation({ mutationFn: (id: string) => api(`/api/stories/${storyId}/cast/${id}`, { method: "DELETE" }), onSettled: done }),
  };
}

export function useImportStory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (form: FormData) => api<{ story: { id: string; pages: number } }>("/api/stories", { method: "POST", body: form }).then((r) => r.story),
    onSettled: () => { void qc.invalidateQueries({ queryKey: keys.stories }); notifyStoryChanged(); },
  });
}
