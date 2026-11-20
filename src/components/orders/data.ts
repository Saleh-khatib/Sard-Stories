"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PhotoCheck } from "@/db/schema";
import type { OrderRow, OrderSlot } from "@/orders/story-orders";
import type { OrderView } from "@/orders/view";
import type { FeatureCard } from "@/pipeline/sheet";
import type { OrderEstimateSettings } from "@/pipeline/estimate";
import { api } from "../cast/data";

export type OrderForm = { storyId: string; name: string; version: number; slots: OrderSlot[]; estimate: OrderEstimateSettings };
export type PersonInput = { tag: string; keep: boolean; name: string; gender: "boy" | "girl" | null; photo: File | null };

export const orderKeys = { all: ["orders"] as const, form: (story: string) => ["orders", "form", story] as const, one: (id: string) => ["orders", "one", id] as const };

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
      fd.set("people", JSON.stringify(o.people.map((p) => (p.keep ? { tag: p.tag, keep: true } : { tag: p.tag, name: p.name, gender: p.gender }))));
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
