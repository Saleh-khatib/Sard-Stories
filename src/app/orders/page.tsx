"use client";

import { Package, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useOrders } from "@/components/orders/data";
import { ORDER_STATUS, money } from "@/components/orders/status";
import { Button, EmptyState, PageHeader, StatusPill, cn } from "@/components/ui";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function Orders() {
  const orders = useOrders();
  const made = useSearchParams().get("made");
  const router = useRouter();
  const newOrder = <Button icon={Plus} onClick={() => router.push("/orders/new")}>New order</Button>;
  const rows = orders.data ?? [];

  return (
    <div>
      <PageHeader title="Orders" subtitle="Each order is one personalised book, made from a published story." actions={rows.length > 0 ? newOrder : undefined} />
      {orders.error && <p role="alert" className="text-sm text-bad">{orders.error.message}</p>}
      {orders.isPending ? <p className="text-sm text-mute" role="status">Loading orders…</p> : rows.length === 0 ? (
        <EmptyState icon={Package} action={newOrder}>No orders yet. Start one from a published story.</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="border-b border-line text-xs text-mute">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Book</th>
                <th scope="col" className="px-4 py-3 font-medium">Customer</th>
                <th scope="col" className="px-4 py-3 font-medium">Status</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Cost</th>
                <th scope="col" className="px-4 py-3 font-medium">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((o) => {
                const s = ORDER_STATUS[o.status as keyof typeof ORDER_STATUS] ?? ORDER_STATUS.draft;
                return (
                  <tr key={o.id} className={cn("hover:bg-soft", o.id === made && "bg-brand/5")}>
                    <td className="px-4 py-3">
                      <Link href={`/orders/${o.id}`} className="font-medium underline-offset-4 hover:underline focus-visible:underline">{o.children.map((c) => c.name).join(", ") || "—"}</Link>
                      <p className="text-xs text-mute">{o.storyName ?? "A story"}{o.storyVersion ? <span className="font-mono"> v{o.storyVersion}</span> : null}</p>
                    </td>
                    <td className="px-4 py-3">{o.customer ?? <span className="text-mute">—</span>}</td>
                    <td className="px-4 py-3"><StatusPill status={s.pill}>{s.label}</StatusPill></td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {o.actualCost > 0 ? money(o.actualCost) : <span className="text-mute">about {money(o.estCost)}</span>}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-mute">{day(o.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function OrdersPage() {
  return <Suspense><Orders /></Suspense>;
}
