"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PhotoCheck } from "@/db/schema";
import type { OrderRow, OrderSlot } from "@/orders/story-orders";
import type { OrderEstimateSettings } from "@/pipeline/estimate";
import { api } from "../cast/data";

export type OrderForm = { storyId: string; name: string; version: number; slots: OrderSlot[]; estimate: OrderEstimateSettings };
export type PersonInput = { tag: string; keep: boolean; name: string; gender: "boy" | "girl" | null; photo: File | null };

export const orderKeys = { all: ["orders"] as const, form: (story: string) => ["orders", "form", story] as const };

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
      return api<{ order: { id: string; estimateUsd: number } }>("/api/orders", { method: "POST", body: fd }).then((r) => r.order);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: orderKeys.all }),
  });
}
