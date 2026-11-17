import type { ReactNode } from "react";
import { LabNav } from "@/components/LabNav";

/** Tools around the workflow: the image studio and the M1 experiment. */
export default function LabLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <LabNav />
      {children}
    </>
  );
}
