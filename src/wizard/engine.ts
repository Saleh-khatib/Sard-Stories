import type { Step } from "./types";

/** Moving through a wizard. Pure: the same answers always give the same steps. */

export type Answers = Record<string, unknown>;

export function visibleSteps(steps: Step[], answers: Answers): Step[] {
  return steps.filter((s) => !s.showIf || answers[s.showIf.field] === s.showIf.equals);
}

/** The step to open: the one asked for if it exists, else the first. */
export function stepOrFirst(steps: Step[], answers: Answers, id: string | null | undefined): Step {
  const list = visibleSteps(steps, answers);
  return list.find((s) => s.id === id) ?? list[0]!;
}

export function neighbours(steps: Step[], answers: Answers, id: string): { prev: Step | null; next: Step | null; index: number; total: number } {
  const list = visibleSteps(steps, answers);
  const i = Math.max(0, list.findIndex((s) => s.id === id));
  return { prev: list[i - 1] ?? null, next: list[i + 1] ?? null, index: i, total: list.length };
}

/** "Step 3 of 11" and a 0-100 bar. */
export function progress(steps: Step[], answers: Answers, id: string): { n: number; total: number; pct: number; text: string } {
  const { index, total } = neighbours(steps, answers, id);
  return { n: index + 1, total, pct: total ? ((index + 1) / total) * 100 : 0, text: `Step ${index + 1} of ${total}` };
}

/** Fill {name} and other {field} references in a title from the answers; an empty answer reads "your story". */
export function fill(text: string, answers: Answers): string {
  return text.replace(/\{([a-zA-Z]+)\}/g, (_, k: string) => {
    const v = answers[k];
    return typeof v === "string" && v.trim() ? v.trim() : k === "name" ? "your story" : "";
  });
}
