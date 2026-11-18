import type { Transition, Variants } from "motion/react";

/**
 * The app's one motion vocabulary. Screens import these instead of writing transition literals,
 * so every add, edit, tag and step feels the same. Only transform and opacity are animated.
 * MotionConfig reducedMotion="user" (providers.tsx) turns the transforms off for people who ask for less motion.
 */

export const DURATION = { fast: 0.16, base: 0.22, slow: 0.26 } as const;
export const EASE = [0.22, 1, 0.36, 1] as const;

export const SPRING = {
  /** Presses, toggles and shared indicators (active tab, nav bar). */
  snappy: { type: "spring", stiffness: 500, damping: 34 },
  /** Panels and bars that slide in. */
  soft: { type: "spring", stiffness: 380, damping: 32 },
} as const satisfies Record<string, Transition>;

export const tween = (d: keyof typeof DURATION = "base"): Transition => ({ duration: DURATION[d], ease: EASE });

/** Tactile press for buttons and toggles. No hover lift: dense tool UI should not move under the pointer. */
export const press = { whileTap: { scale: 0.97 }, transition: SPRING.snappy } as const;

/** Items entering or leaving a list (cast members, heads, instances, jobs). Pair with `layout="position"`. */
export const listItem: Variants = {
  hidden: { opacity: 0, scale: 0.96 },
  show: { opacity: 1, scale: 1, transition: tween("base") },
  exit: { opacity: 0, scale: 0.92, transition: tween("fast") },
};

/** Parent of `listItem` for a first render. Kept short so a long grid never waits on its tail. */
export const listStagger: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.03, delayChildren: 0 } } };

/** Inspectors and drawers that slide in beside the canvas, never over it. */
export const panelSlide: Variants = {
  hidden: { opacity: 0, x: 16 },
  show: { opacity: 1, x: 0, transition: SPRING.soft },
  exit: { opacity: 0, x: 16, transition: tween("fast") },
};

/** A sheet that slides in from the right edge over the page. */
export const sheet: Variants = {
  hidden: { x: "100%" },
  show: { x: 0, transition: SPRING.soft },
  exit: { x: "100%", transition: tween("base") },
};

/** Small popovers and dialogs. */
export const fadeScale: Variants = {
  hidden: { opacity: 0, scale: 0.97 },
  show: { opacity: 1, scale: 1, transition: tween("fast") },
  exit: { opacity: 0, scale: 0.97, transition: tween("fast") },
};

/** Status messages and toasts. */
export const notice: Variants = {
  hidden: { opacity: 0, y: -6 },
  show: { opacity: 1, y: 0, transition: tween("base") },
  exit: { opacity: 0, transition: tween("fast") },
};

/**
 * Page entrance along the pipeline. dir 1 moves forward (Cast to Scenes), -1 back, 0 has no direction.
 * Under reduced motion the caller skips the entrance entirely (initial={false}), so content is never left hidden.
 */
export const step = (dir: -1 | 0 | 1): Variants => ({
  hidden: { opacity: 0, x: dir * 8, y: dir === 0 ? 8 : 0 },
  show: { opacity: 1, x: 0, y: 0, transition: tween("base") },
});

/** Wizard steps: forward slides in from the right, back from the left, with a fade. */
export const slide = (dir: -1 | 0 | 1): Variants => ({
  hidden: { opacity: 0, x: dir * 40 },
  show: { opacity: 1, x: 0, transition: tween("slow") },
});

/** Above this many changed items a list skips layout animation and simply re-renders (bulk tag, accept all). */
export const LAYOUT_ANIMATION_LIMIT = 60;
