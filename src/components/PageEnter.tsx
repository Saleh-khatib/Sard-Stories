"use client";

import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { step } from "@/lib/motion";

// The first page load renders in place: server HTML must never start hidden (a slow or failed script would leave it blank).
// Only in-app navigations, which remount a template, get the entrance.
let navigated = false;

/** A page's entrance. dir follows the pipeline: 1 forward (Cast to Scenes), -1 back, 0 no direction. */
export function PageEnter({ dir = 0, children }: { dir?: -1 | 0 | 1; children: ReactNode }) {
  const reduce = useReducedMotion();
  const animate = navigated && !reduce;
  useEffect(() => { navigated = true; }, []);
  return (
    <motion.div variants={step(dir)} initial={animate ? "hidden" : false} animate="show">
      {children}
    </motion.div>
  );
}
