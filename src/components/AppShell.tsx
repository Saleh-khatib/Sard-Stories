"use client";

import { Crosshair, FlaskConical, SlidersHorizontal, Sparkles, Users } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { SardLogo } from "./SardLogo";
import { SkipLink, cn } from "./ui";

// The order the work happens in, then the tools around it.
const GROUPS = [
  { label: "Workflow", items: [{ href: "/cast", label: "Cast", icon: Users }, { href: "/tag", label: "Scenes", icon: Crosshair }] },
  { label: "Tools", items: [{ href: "/studio", label: "Image studio", icon: Sparkles }, { href: "/m1", label: "Experiment", icon: FlaskConical }] },
  { label: "System", items: [{ href: "/settings", label: "Settings", icon: SlidersHorizontal }] },
];
const ALL = GROUPS.flatMap((g) => g.items);

function Brand() {
  return (
    <Link href="/cast" className="flex min-h-11 items-center gap-3" aria-label="Sard Story Books home">
      <SardLogo className="h-9 w-auto text-ink" />
      <span className="text-lg font-medium leading-tight">Story Books</span>
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const active = (href: string) => path === href || path.startsWith(`${href}/`);
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[240px_1fr]">
      <SkipLink />
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r border-line bg-surface p-4 md:flex">
        <Brand />
        <nav className="flex flex-col gap-5" aria-label="Main">
          {GROUPS.map((g) => (
            <div key={g.label} className="grid gap-1">
              <p className="px-3 text-xs font-medium uppercase tracking-wider text-mute">{g.label}</p>
              {g.items.map((n) => (
                <Link key={n.href} href={n.href} aria-current={active(n.href) ? "page" : undefined} className={cn("relative flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors", active(n.href) ? "font-semibold text-ink" : "text-mute hover:text-ink")}>
                  {active(n.href) && <motion.span layoutId="nav-bar" className="absolute bottom-2.5 left-0 top-2.5 w-1 rounded-full bg-brand" transition={{ type: "spring", stiffness: 420, damping: 36 }} aria-hidden />}
                  <n.icon className="relative size-5" aria-hidden />
                  <span className="relative">{n.label}</span>
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <p className="mt-auto px-3 text-xs text-mute">Runs on this computer</p>
      </aside>

      <div className="min-w-0">
        <header className="flex h-16 items-center border-b border-line bg-surface px-4 md:hidden">
          <Brand />
        </header>
        <main id="main" tabIndex={-1} className="mx-auto outline-none w-full max-w-6xl px-4 pb-28 pt-6 md:px-10 md:pb-12 md:pt-10">{children}</main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface px-1 pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Main">
        {ALL.map((n) => (
          <Link key={n.href} href={n.href} aria-current={active(n.href) ? "page" : undefined} className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium", active(n.href) ? "text-ink" : "text-mute")}>
            <n.icon className={cn("size-5", active(n.href) && "text-brand")} aria-hidden />
            {n.label === "Image studio" ? "Studio" : n.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
