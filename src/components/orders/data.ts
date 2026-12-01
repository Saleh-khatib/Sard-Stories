"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PhotoCheck } from "@/db/schema";
import type { OrderRow, OrderSlot } from "@/orders/story-orders";
import type { OrderView } from "@/orders/view";
import type { OrderBook } from "@/orders/book";
import type { PdfStatus } from "@/orders/pdf";
import type { BookPreview } from "../stories/data";
import type { FeatureCard } from "@/pipeline/sheet";
import type { OrderEstimateSettings } from "@/pipeline/estimate";
import { api } from "../cast/data";

export type OrderForm = { storyId: string; name: string; version: number; slots: OrderSlot[]; estimate: OrderEstimateSettings };
export type PersonInput = { tag: string; keep: boolean; name: string; /** Where the story shows it ({tag.full}); empty reads as the name. */ fullName?: string; gender: "boy" | "girl" | null; photo: File | null; /** With `keep`: painted as this other person of the order instead of as drawn. */ standIn?: string };

export const orderKeys = { all: ["orders"] as const, form: (story: string) => ["orders", "form", story] as const, one: (id: string) => ["orders", "one", id] as const, book: (id: string) => ["orders", "book", id] as const };

/** The order's book to flip through (fetched when opened, fresh each time: pages may have been redone). */
export const useOrderBook = (id: string, open: boolean) =>
  useQuery({ queryKey: orderKeys.book(id), queryFn: () => api<BookPreview & Pick<OrderBook, "slots">>(`/api/orders/${encodeURIComponent(id)}/book`), enabled: open && !!id, staleTime: 0 });

export const useOrders = () => useQuery({ queryKey: orderKeys.all, queryFn: () => api<{ orders: OrderRow[] }>("/api/orders").then((r) => r.orders) });

export const useOrderForm = (storyId: string) =>
  useQuery({ queryKey: orderKeys.form(storyId), queryFn: () => api<{ form: OrderForm }>(`/api/orders/form?story=${encodeURIComponent(storyId)}`).then((r) => r.form), enabled: !!storyId });

export function checkPhoto(file: File): Promise<PhotoCheck> {
  const fd = new FormData();
  fd.set("photo", file);
  return api<{ check: PhotoCheck }>("/api/orders/photo-check", { method: "POST", body: fd }).then((r) => r.check);
}

export function useCreateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (o: { storyId: string; customer: { name: string; phone: string; notes: string }; people: PersonInput[] }) => {
      const fd = new FormData();
      fd.set("storyId", o.storyId);
      fd.set("customerName", o.customer.name);
      fd.set("customerPhone", o.customer.phone);
      fd.set("customerNotes", o.customer.notes);
      fd.set("people", JSON.stringify(o.people.map((p) => (p.keep ? { tag: p.tag, keep: true, standIn: p.standIn || undefined } : { tag: p.tag, name: p.name, fullName: p.fullName?.trim() || undefined, gender: p.gender }))));
      for (const p of o.people) if (!p.keep && p.photo) fd.set(`photo-${p.tag}`, p.photo);
      return api<{ order: { id: string; estimateUsd: number }; queued: boolean; queueError: string | null }>("/api/orders", { method: "POST", body: fd }).then((r) => ({ ...r.order, queued: r.queued, queueError: r.queueError }));
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: orderKeys.all }),
  });
}

/** One order, polled while its sheets or pictures are being made. */
export const useOrder = (id: string) =>
  useQuery({
    queryKey: orderKeys.one(id),
    queryFn: () => api<{ order: OrderView; workers: number | null }>(`/api/orders/${encodeURIComponent(id)}`),
    refetchInterval: (q) => {
      const s = q.state.data?.order.status;
      return s === "sheets" || s === "running" || s === "draft" ? 3000 : false;
    },
  });

export type OrderAction = { action: "start" } | { action: "approve"; tag: string } | { action: "regenerate"; tag: string; featureCard?: FeatureCard };

export function useOrderAction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: OrderAction) => api<{ allApproved?: boolean; pages?: number }>(`/api/orders/${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(a) }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: orderKeys.one(id) }); void qc.invalidateQueries({ queryKey: orderKeys.all }); },
  });
}

/** Starts the browser download of the order's built PDF (the file is large, so the browser fetches it from the server). */
function downloadPdf(id: string) {
  const a = document.createElement("a");
  a.href = `/api/orders/${encodeURIComponent(id)}/pdf`;
  a.download = "";
  document.body.append(a);
  a.click();
  a.remove();
}

/**
 * The order's print PDF. The server builds it in the background, one build per order: a second click or a page
 * refresh joins the running build instead of starting another. While a build runs the status is polled; when a build
 * this page watched finishes, its download starts by itself.
 */
export function usePdf(id: string) {
  const qc = useQueryClient();
  const key = ["orders", "pdf", id] as const;
  const status = useQuery({
    queryKey: key,
    queryFn: () => api<PdfStatus>(`/api/orders/${encodeURIComponent(id)}/pdf?status`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data?.job?.state === "building" ? 3000 : false),
  });
  const start = useMutation({
    mutationFn: () => api<PdfStatus>(`/api/orders/${encodeURIComponent(id)}/pdf`, { method: "POST" }),
    onSuccess: (d) => qc.setQueryData(key, d),
  });
  const job = status.data?.job ?? null;
  const building = job?.state === "building";

  // Download when a build this page saw running has finished.
  const watched = useRef<string | null>(null);
  useEffect(() => {
    if (!job) return;
    if (job.state === "building") watched.current = job.startedAt;
    else if (job.state === "done" && watched.current === job.startedAt) {
      watched.current = null;
      downloadPdf(id);
    }
  }, [job, id]);

  // Seconds since the build started, ticking while it runs.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!building) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [building]);
  const elapsed = building && job ? Math.max(0, Math.round((now - Date.parse(job.startedAt)) / 1000)) : 0;

  const file = status.data?.file ?? null;
  return {
    building,
    elapsed,
    starting: start.isPending,
    /** A built PDF that matches the order's current pages. */
    ready: !!file && !file.stale && !building,
    file,
    result: job?.state === "done" ? job.result : null,
    error: start.error?.message ?? (job?.state === "failed" ? job.error : null),
    build: () => start.mutateAsync().catch(() => undefined),
    download: () => downloadPdf(id),
  };
}
