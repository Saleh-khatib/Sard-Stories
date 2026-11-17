import { castVar } from "../../lib/colors";
import type { Cast, Head } from "./data";

export type Filter = "todo" | "suggested" | "tagged" | "ignored" | "all";

/** A person and their ages, in list order. Heads are tagged to an age, or to the person when there are no ages. */
export type Person = { person: Cast; ages: Cast[]; colour: string };
export function people(cast: Cast[]): Person[] {
  return cast.filter((c) => !c.parentId).map((p, i) => ({ person: p, ages: cast.filter((c) => c.parentId === p.id), colour: castVar(i) }));
}

/** Everything a head can be tagged to, in list order; the first nine get the number keys 1 to 9. */
export type Target = { cast: Cast; colour: string; key: number | null; label: string };
export function targets(list: Person[]): Target[] {
  const out: Target[] = [];
  for (const p of list) {
    for (const c of p.ages.length ? p.ages : [p.person]) out.push({ cast: c, colour: p.colour, key: out.length < 9 ? out.length + 1 : null, label: c.name });
  }
  return out;
}

export const colourOf = (list: Person[]) => {
  const m = new Map<string, string>();
  for (const p of list) { m.set(p.person.id, p.colour); for (const a of p.ages) m.set(a.id, p.colour); }
  return m;
};

const IN: Record<Filter, (h: Head) => boolean> = {
  todo: (h) => !h.castId && !h.ignored,
  suggested: (h) => !h.castId && !h.ignored && !!h.suggestedCastId,
  tagged: (h) => !!h.castId,
  ignored: (h) => h.ignored,
  all: () => true,
};
export const inFilter = (f: Filter) => IN[f];
export const countAll = (heads: Head[]) => Object.fromEntries((Object.keys(IN) as Filter[]).map((f) => [f, heads.filter(IN[f]).length])) as Record<Filter, number>;

/** Heads grouped by page, in page order. */
export function byPage(heads: Head[]): { page: number; heads: Head[] }[] {
  const m = new Map<number, Head[]>();
  for (const h of heads) m.set(h.page, [...(m.get(h.page) ?? []), h]);
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([page, list]) => ({ page, heads: list }));
}

/** The ids from a to b (inclusive) in display order, for shift-click range selection. */
export function range(order: string[], a: string, b: string): string[] {
  const i = order.indexOf(a), j = order.indexOf(b);
  if (i < 0 || j < 0) return [b];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}
