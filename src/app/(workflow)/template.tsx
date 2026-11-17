"use client";

import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { PageEnter } from "@/components/PageEnter";

// Pipeline order: moving forward enters from the right, going back from the left.
const ORDER = ["/cast", "/tag"];
const indexOf = (p: string) => ORDER.findIndex((r) => p === r || p.startsWith(`${r}/`));
let last = -1;

export default function WorkflowTemplate({ children }: { children: ReactNode }) {
  const now = indexOf(usePathname());
  const dir = last < 0 || now < 0 || now === last ? 0 : now > last ? 1 : -1;
  useEffect(() => { last = now; }, [now]);
  return <PageEnter dir={dir}>{children}</PageEnter>;
}
