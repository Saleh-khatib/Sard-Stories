"use client";

import { FlaskConical, Sparkles } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SPRING } from "@/lib/motion";
import { cn } from "./ui";

export const LAB = [
  { href: "/studio", label: "Image studio", icon: Sparkles },
  { href: "/m1", label: "M1 experiment", icon: FlaskConical },
];

/** Switches between the Lab tools; the only way between them on a phone, where the Lab is one tab. */
export function LabNav() {
  const path = usePathname();
  return (
    <nav aria-label="Lab" className="mb-6 flex items-center gap-3 border-b border-line pb-3">
      <span className="text-xs font-medium uppercase tracking-wider text-mute">Lab</span>
      <ul className="flex gap-1">
        {LAB.map((t) => {
          const on = path === t.href || path.startsWith(`${t.href}/`);
          return (
            <li key={t.href}>
              <Link href={t.href} aria-current={on ? "page" : undefined} className={cn("relative inline-flex h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors md:pointer-fine:h-9", on ? "text-ink" : "text-mute hover:text-ink")}>
                {on && (
                  <motion.span layoutId="lab-tab" className="absolute inset-0 rounded-lg bg-soft ring-1 ring-inset ring-ink/25" transition={SPRING.snappy} aria-hidden>
                    <span className="absolute inset-x-3 bottom-1 h-0.5 rounded-full bg-brand" />
                  </motion.span>
                )}
                <t.icon className="relative size-4" aria-hidden />
                <span className="relative">{t.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
