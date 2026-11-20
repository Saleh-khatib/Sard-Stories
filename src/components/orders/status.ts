import type { OrderStatus } from "@/db/schema";

/** How each order status reads on screen: a pill (icon and colour) and words. */
export const ORDER_STATUS: Record<OrderStatus, { pill: "ok" | "warn" | "bad" | "info" | "busy"; label: string }> = {
  draft: { pill: "info", label: "Not started" },
  sheets: { pill: "busy", label: "Making sheets" },
  approve: { pill: "warn", label: "Approve sheets" },
  running: { pill: "busy", label: "Generating" },
  flagged: { pill: "warn", label: "Needs a look" },
  done: { pill: "ok", label: "Ready to review" },
  error: { pill: "bad", label: "Failed" },
};

export const money = (n: number) => `$${n.toFixed(2)}`;
