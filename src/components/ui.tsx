"use client";

import { motion, type HTMLMotionProps, type Variants } from "motion/react";
import { AlertTriangle, Check as CheckIcon, CheckCircle2, Info, Loader2, X, XCircle, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { SPRING, panelSlide, press, tween } from "@/lib/motion";

export const cn = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

export const stagger: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.04 } } };
export const rise: Variants = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: tween("base") } };

/*
 * Sizing: 44px on phones and touch screens, compact on a desktop with a mouse (md + pointer-fine).
 * Hierarchy: one `primary` per region (the action that moves the work on). `secondary` for the other real actions,
 * `ghost` for quiet ones (clear, cancel, select all), `danger` for destructive ones.
 */
type Variant = "primary" | "secondary" | "ghost" | "danger";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-brand text-on-brand hover:bg-brand-hover",
  secondary: "border border-ink/30 bg-transparent text-ink hover:bg-soft",
  ghost: "text-ink hover:bg-soft",
  danger: "border border-bad/60 text-bad hover:bg-bad/10",
};
const SIZES = {
  sm: "h-11 px-4 text-sm md:pointer-fine:h-9 md:pointer-fine:px-3",
  md: "h-11 px-5 text-sm md:pointer-fine:h-10",
  lg: "h-12 px-6 text-base",
};

export function Button({ variant = "primary", size = "md", loading, icon: Icon, className, children, disabled, ...rest }: HTMLMotionProps<"button"> & { variant?: Variant; size?: keyof typeof SIZES; loading?: boolean; icon?: LucideIcon; children?: ReactNode }) {
  const off = disabled || loading;
  return (
    <motion.button
      whileTap={off ? undefined : press.whileTap}
      transition={press.transition}
      disabled={off}
      className={cn("inline-flex select-none items-center justify-center gap-2 rounded-xl font-medium transition-colors disabled:pointer-events-none disabled:opacity-45", SIZES[size], VARIANTS[variant], className)}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon ? <Icon className="size-4" aria-hidden /> : null}
      {children}
    </motion.button>
  );
}

/** A square icon-only button. The label is required: it names the button and shows as a tooltip, with its shortcut. */
export function IconButton({ icon: Icon, label, shortcut, active, className, ...rest }: Omit<HTMLMotionProps<"button">, "children"> & { icon: LucideIcon; label: string; shortcut?: string; active?: boolean }) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-keyshortcuts={shortcut}
      whileTap={rest.disabled ? undefined : press.whileTap}
      transition={press.transition}
      className={cn("grid size-11 shrink-0 place-items-center rounded-xl transition-colors disabled:pointer-events-none disabled:opacity-45 md:pointer-fine:size-9", active ? "bg-soft text-ink" : "text-mute hover:bg-soft hover:text-ink", className)}
      {...rest}
    >
      <Icon className="size-4" aria-hidden />
    </motion.button>
  );
}

/** A keyboard key, for shortcut hints. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-grid min-w-5 place-items-center rounded-md border border-line bg-canvas px-1 font-mono text-[11px] leading-5 text-mute">{children}</kbd>;
}

/**
 * The one surface level. A Card holds content directly: rows inside it are separated by dividers
 * (`divide-y divide-line`), never by another bordered or filled box.
 */
export function Card({ className, children, ...rest }: HTMLMotionProps<"section">) {
  return (
    <motion.section className={cn("rounded-2xl border border-line bg-surface p-5 md:p-6", className)} {...rest}>
      {children}
    </motion.section>
  );
}

const TONES = { neutral: "bg-soft text-mute", info: "bg-accent/15 text-accent", ok: "bg-ok/15 text-ok", warn: "bg-warn/15 text-warn", bad: "bg-bad/15 text-bad" };
export function Badge({ tone = "neutral", icon: Icon, children }: { tone?: keyof typeof TONES; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium", TONES[tone])}>
      {Icon && <Icon className={cn("size-3.5", Icon === Loader2 && "animate-spin")} aria-hidden />}
      {children}
    </span>
  );
}

/** Status with its icon always shown, so it never relies on colour alone. */
const STATUS: Record<"ok" | "warn" | "bad" | "info" | "busy", { tone: keyof typeof TONES; icon: LucideIcon }> = {
  ok: { tone: "ok", icon: CheckCircle2 },
  warn: { tone: "warn", icon: AlertTriangle },
  bad: { tone: "bad", icon: XCircle },
  info: { tone: "info", icon: Info },
  busy: { tone: "info", icon: Loader2 },
};
export function StatusPill({ status, children }: { status: keyof typeof STATUS; children: ReactNode }) {
  const s = STATUS[status];
  return <Badge tone={s.tone} icon={s.icon}>{children}</Badge>;
}

export const fieldCls = "h-11 rounded-xl border border-ink/30 bg-canvas px-3 text-sm text-ink placeholder:text-mute focus-visible:border-accent md:pointer-fine:h-10";

/** A control with a label you can see. Use it instead of an aria-label or a placeholder alone. */
export function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <label className={cn("grid content-start gap-1.5 text-sm font-medium", className)}>
      <span>{label}</span>
      {children}
      {hint && <span className="text-xs font-normal text-mute">{hint}</span>}
    </label>
  );
}

/**
 * A row of mutually exclusive choices. The selected one is raised in a neutral fill with a brand underline,
 * so the brand fill stays reserved for the screen's primary action.
 * semantics="tabs" for real tabs (it switches the panel below); the default is a toggle group (filters, modes).
 */
export function Segmented<T extends string>({ id, value, onChange, options, className, semantics = "toggle", label }: { id: string; value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: LucideIcon }[]; className?: string; semantics?: "toggle" | "tabs"; label?: string }) {
  const tabs = semantics === "tabs";
  return (
    <div role={tabs ? "tablist" : "group"} aria-label={label} className={cn("inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-line p-1", className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role={tabs ? "tab" : undefined}
            aria-selected={tabs ? active : undefined}
            aria-pressed={tabs ? undefined : active}
            onClick={() => onChange(o.value)}
            className={cn("relative h-11 whitespace-nowrap rounded-lg px-4 text-sm font-medium transition-colors md:pointer-fine:h-9", active ? "text-ink" : "text-mute hover:text-ink")}
          >
            {active && (
              <motion.span layoutId={`seg-${id}`} className="absolute inset-0 rounded-lg bg-soft ring-1 ring-inset ring-ink/25" transition={SPRING.snappy} aria-hidden>
                <span className="absolute inset-x-3 bottom-1 h-0.5 rounded-full bg-brand" />
              </motion.span>
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">{o.icon && <o.icon className="size-4" aria-hidden />}{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function ProgressBar({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-soft", className)} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <motion.div className="h-full rounded-full bg-brand" initial={false} animate={{ width: `${Math.max(0, Math.min(100, value))}%` }} transition={{ type: "spring", stiffness: 120, damping: 22 }} />
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-3xl md:text-4xl">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-mute">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

/** An on/off choice shown as a chip. Checked is marked by the tick and the border, not by a brand fill. */
export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} onClick={onChange} className={cn("inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-medium transition-colors md:pointer-fine:h-10", checked ? "border-brand bg-brand/10 text-ink" : "border-ink/30 bg-transparent text-ink hover:bg-soft")}>
      <span className={cn("grid size-4 place-items-center rounded-full border", checked ? "border-brand bg-brand text-on-brand" : "border-mute")}>{checked && <CheckIcon className="size-3" strokeWidth={3} aria-hidden />}</span>
      {label}
    </button>
  );
}

/** A friendly empty or not-ready state: one icon, one sentence, at most one action. */
export function EmptyState({ icon: Icon, children, action, className }: { icon: LucideIcon; children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("grid place-items-center gap-3 rounded-2xl border border-dashed border-line px-6 py-14 text-center text-mute", className)}>
      <Icon className="size-8" aria-hidden />
      <p className="max-w-md">{children}</p>
      {action}
    </div>
  );
}

/**
 * A side panel for editing the selected item next to the canvas or grid, so the work stays in view.
 * Render it inside <AnimatePresence> to animate it in and out.
 */
export function Inspector({ title, onClose, children, className }: { title: string; onClose?: () => void; children: ReactNode; className?: string }) {
  return (
    <motion.aside variants={panelSlide} initial="hidden" animate="show" exit="exit" aria-label={title} className={cn("rounded-2xl border border-line bg-surface p-4", className)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-lg">{title}</h2>
        {onClose && <IconButton icon={X} label="Close" onClick={onClose} />}
      </div>
      {children}
    </motion.aside>
  );
}

/** First focusable element on every page: jumps past the navigation to the main content. */
export function SkipLink({ href = "#main" }: { href?: string }) {
  return (
    <a href={href} className="sr-only z-[60] rounded-xl bg-brand px-4 py-3 font-medium text-on-brand focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
      Skip to content
    </a>
  );
}
