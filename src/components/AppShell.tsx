"use client";

import { ChevronDown, Crosshair, FlaskConical, Library, Package, SlidersHorizontal, Users, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { SPRING, listItem } from "@/lib/motion";
import { LAB } from "./LabNav";
import { SardLogo } from "./SardLogo";
import { SkipLink, cn } from "./ui";

type Item = { href: string; label: string; icon: LucideIcon };

// The work, in the order it happens: a story is made (Stories, Cast, Scenes), then ordered. The PDF joins in M5.
const WORKFLOW: Item[] = [{ href: "/stories", label: "Stories", icon: Library }, { href: "/cast", label: "Cast", icon: Users }, { href: "/tag", label: "Scenes", icon: Crosshair }, { href: "/orders", label: "Orders", icon: Package }];
const SETTINGS: Item = { href: "/settings", label: "Settings", icon: SlidersHorizontal };
// A phone gets Stories, the workflow, one Lab tab (the Lab switches tools itself) and Settings.
const MOBILE: (Item & { match: string[] })[] = [
  ...WORKFLOW.map((i) => ({ ...i, match: [i.href] })),
  { href: "/studio", label: "Lab", icon: FlaskConical, match: LAB.map((l) => l.href) },
  { ...SETTINGS, match: [SETTINGS.href] },
];
const LAB_OPEN = "sard-nav-lab-open";

function Brand() {
  return (
    <Link href="/stories" className="flex min-h-11 items-center gap-3" aria-label="Sard Story Books home">
      <SardLogo className="h-9 w-auto text-ink" />
      <span className="text-lg font-medium leading-tight">Story Books</span>
    </Link>
  );
}

function NavLink({ item, on }: { item: Item; on: boolean }) {
  return (
    <Link href={item.href} aria-current={on ? "page" : undefined} className={cn("relative flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors md:pointer-fine:h-10", on ? "font-semibold text-ink" : "text-mute hover:text-ink")}>
      {on && <motion.span layoutId="nav-bar" className="absolute bottom-2.5 left-0 top-2.5 w-1 rounded-full bg-brand" transition={SPRING.snappy} aria-hidden />}
      <item.icon className="relative size-5" aria-hidden />
      <span className="relative">{item.label}</span>
    </Link>
  );
}

const Heading = ({ children }: { children: ReactNode }) => <p className="px-3 text-xs font-medium uppercase tracking-wider text-mute">{children}</p>;

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const active = (href: string) => path === href || path.startsWith(`${href}/`);
  const inLab = LAB.some((l) => active(l.href));

  // The Lab is folded away by default; it opens on a Lab page and remembers being opened on this computer.
  const [labOpen, setLabOpen] = useState(false);
  useEffect(() => { try { setLabOpen(localStorage.getItem(LAB_OPEN) === "1"); } catch { /* storage unavailable */ } }, []);
  const toggleLab = () => setLabOpen((v) => { try { localStorage.setItem(LAB_OPEN, v ? "0" : "1"); } catch { /* storage unavailable */ } return !v; });
  const showLab = labOpen || inLab;

  // The Create Story wizard is a focused, full-screen task: no navigation behind it.
  if (/^\/stories\/(new|[^/]+\/edit)(\/|$)/.test(path)) return <><SkipLink />{children}</>;
  // A book laid out for print: only its pages, nothing around them.
  if (/^\/orders\/[^/]+\/print\/?$/.test(path)) return <>{children}</>;

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[240px_1fr]">
      <SkipLink />
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r border-line bg-surface p-4 md:flex">
        <Brand />
        <nav className="flex flex-col gap-5" aria-label="Main">
          <div className="grid gap-1">
            <Heading>Workflow</Heading>
            {WORKFLOW.map((n) => <NavLink key={n.href} item={n} on={active(n.href)} />)}
          </div>

          <div className="grid gap-1">
            <button type="button" onClick={toggleLab} aria-expanded={showLab} aria-controls="nav-lab" disabled={inLab} className="flex h-9 items-center justify-between rounded-lg px-3 text-xs font-medium uppercase tracking-wider text-mute transition-colors hover:text-ink disabled:cursor-default disabled:hover:text-mute">
              Lab
              {!inLab && <ChevronDown className={cn("size-4 transition-transform", showLab && "rotate-180")} aria-hidden />}
            </button>
            <AnimatePresence initial={false}>
              {showLab && (
                <motion.div id="nav-lab" className="grid gap-1" variants={listItem} initial="hidden" animate="show" exit="exit">
                  {LAB.map((n) => <NavLink key={n.href} item={n} on={active(n.href)} />)}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="grid gap-1">
            <Heading>System</Heading>
            <NavLink item={SETTINGS} on={active(SETTINGS.href)} />
          </div>
        </nav>
        <p className="mt-auto px-3 text-xs text-mute">Runs on this computer</p>
      </aside>

      <div className="min-w-0">
        <header className="flex h-16 items-center border-b border-line bg-surface px-4 md:hidden">
          <Brand />
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl px-4 pb-28 pt-6 outline-none md:px-10 md:pb-12 md:pt-10">{children}</main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-line bg-surface px-1 pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Main">
        {MOBILE.map((n) => {
          const on = n.match.some(active);
          return (
            <Link key={n.href} href={n.href} aria-current={on ? "page" : undefined} className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium", on ? "text-ink" : "text-mute")}>
              <n.icon className={cn("size-5", on && "text-brand")} aria-hidden />
              {n.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
