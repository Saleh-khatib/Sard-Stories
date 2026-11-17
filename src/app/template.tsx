"use client";

import type { ReactNode } from "react";
import { PageEnter } from "@/components/PageEnter";

/** Entrance between areas (Workflow, Lab, Settings). Steps inside the workflow get a direction: see (workflow)/template.tsx. */
export default function Template({ children }: { children: ReactNode }) {
  return <PageEnter>{children}</PageEnter>;
}
