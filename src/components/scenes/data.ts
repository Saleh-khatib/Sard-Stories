"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../cast/data";
import { notifyStoryChanged } from "../story-context";

export type Kind = "character" | "art_text" | "fixed_person" | "added_person";
export type Preview = { box: { left: number; top: number; width: number; height: number; ratio: string }; cropWidth: number; cropHeight: number; outputSize: string };
export type PageRow = { pageId: string; number: number; width: number; height: number; url: string; sceneId: string | null; characters: number; fixedPeople: number; taggedHeads: number };
export type SceneRow = { id: string; name: string; width: number; height: number; url: string | null; instances: number; fixedPeople: number; storyPageId: string | null };
export type Features = { face: boolean; hair: boolean; neck: boolean; ears: boolean };
export type InstRow = { id: string; kind: Kind; slotKey: string; ageStage: string; view: string; originalWords: string | null; newWordsTemplate: string | null; maskUrl: string | null; preview: Preview | null; castId?: string | null; anchor?: string | null; visibleFeatures?: Features | null };
export type SceneDetail = { scene: { id: string; name: string; width: number; height: number; url: string | null; storyPageId: string | null }; instances: InstRow[] };
export type Skipped = { name: string; reason: string };

export const sceneKeys = {
  pages: (storyId: string | null) => ["story-pages", storyId] as const,
  scenes: ["scenes"] as const,
  scene: (id: string | null) => ["scene", id] as const,
};

/** A smaller copy of a served image, for display only. */
export const previewUrl = (src: string, w: number) => `/api/preview?src=${encodeURIComponent(src)}&w=${w}`;

export const useStoryPages = (storyId: string | null) =>
  useQuery({ queryKey: sceneKeys.pages(storyId), queryFn: () => api<{ pages: PageRow[] }>(`/api/stories/${storyId}/scenes`).then((r) => r.pages), enabled: !!storyId });

/** Scenes added on their own (not story pages): the M1 and M2 test scenes. */
export const useOtherScenes = () =>
  useQuery({ queryKey: sceneKeys.scenes, queryFn: () => api<{ scenes: SceneRow[] }>("/api/scenes").then((r) => r.scenes.filter((s) => !s.storyPageId)) });

export const useSceneDetail = (sceneId: string | null) =>
  useQuery({ queryKey: sceneKeys.scene(sceneId), queryFn: () => api<SceneDetail>(`/api/scenes/${sceneId}`), enabled: !!sceneId, placeholderData: (prev) => (prev?.scene.id === sceneId ? prev : undefined) });

function useRefresh(storyId: string | null) {
  const qc = useQueryClient();
  return (sceneId?: string | null) => {
    void qc.invalidateQueries({ queryKey: sceneKeys.pages(storyId) });
    void qc.invalidateQueries({ queryKey: sceneKeys.scenes });
    if (sceneId) void qc.invalidateQueries({ queryKey: sceneKeys.scene(sceneId) });
    notifyStoryChanged();
  };
}

export function useOpenPage(storyId: string | null) {
  const refresh = useRefresh(storyId);
  return useMutation({
    mutationFn: (pageId: string) => api<{ sceneId: string; created: boolean; added: number; skipped: Skipped[] }>(`/api/stories/${storyId}/pages/${pageId}/open`, { method: "POST" }),
    onSettled: (r) => refresh(r?.sceneId),
  });
}

export function useImportCast(storyId: string | null) {
  const refresh = useRefresh(storyId);
  return useMutation({
    mutationFn: (sceneId: string) => api<{ added: number; skipped: Skipped[] }>(`/api/scenes/${sceneId}/import-cast`, { method: "POST" }),
    onSettled: (_r, _e, sceneId) => refresh(sceneId),
  });
}

export function useSaveInstance(storyId: string | null) {
  const refresh = useRefresh(storyId);
  return useMutation({
    mutationFn: ({ sceneId, meta, mask }: { sceneId: string; meta: Record<string, unknown>; mask: Blob }) => {
      const form = new FormData();
      form.set("meta", JSON.stringify(meta));
      form.set("mask", mask, "mask.png");
      return api<{ id: string; maskUrl: string | null; preview: Preview | null }>(`/api/scenes/${sceneId}/instances`, { method: "POST", body: form });
    },
    onSettled: (_r, _e, v) => refresh(v.sceneId),
  });
}

export function useDeleteInstance(storyId: string | null) {
  const refresh = useRefresh(storyId);
  return useMutation({
    mutationFn: ({ sceneId, id }: { sceneId: string; id: string }) => api(`/api/scenes/${sceneId}/instances?instanceId=${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSettled: (_r, _e, v) => refresh(v.sceneId),
  });
}

export function useAddScene() {
  const refresh = useRefresh(null);
  return useMutation({
    mutationFn: ({ file, name }: { file: File; name: string }) => {
      const form = new FormData();
      form.set("file", file);
      form.set("name", name);
      return api<{ scene: { id: string } }>("/api/scenes", { method: "POST", body: form }).then((r) => r.scene);
    },
    onSettled: () => refresh(),
  });
}

/** How far a page is: the story bar and the filmstrip agree on this. */
export function pageStatus(p: PageRow): "done" | "todo" | "none" {
  if (p.taggedHeads === 0 && p.characters === 0) return "none";
  return p.sceneId && p.characters > 0 ? "done" : "todo";
}
