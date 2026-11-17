"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, type ReactNode } from "react";
import { step } from "@/lib/motion";

// The first page load renders in place: server HTML must never start hidden (a slow or failed script would leave it blank).
// Only in-app navigations, which remount this template, get the entrance.
let navigated = false;

export default function Template({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion();
  const animate = navigated && !reduce;
  useEffect(() => { navigated = true; }, []);
  return (
    <motion.div variants={step(0)} initial={animate ? "hidden" : false} animate="show">
      {children}
    </motion.div>
  );
}
