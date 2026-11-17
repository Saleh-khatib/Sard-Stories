// Pure functions: no React, no database. Compare head embeddings and suggest which cast member each head is.

export interface CastHead {
  id: string;
  embedding: number[];
  /** Confirmed cast member (a seed), or null. */
  castId: string | null;
  ignored?: boolean;
  /** Page the head is on and its box area, for the page structure priors. */
  pageId?: string;
  area?: number;
}

export interface Suggestion {
  headId: string;
  castId: string | null;
  score: number;
  runnerUp: number;
}

export function normalize(v: number[]): number[] {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  return v.map((x) => x / n);
}

/** Multiply an embedding by a learned projection (rows = input dim, columns = output dim) and normalise it. */
export function project(v: number[], matrix: number[][] | null | undefined): number[] {
  if (!matrix || !matrix.length) return normalize(v);
  const dim = matrix[0]!.length;
  const out = new Array<number>(dim).fill(0);
  for (let i = 0; i < v.length; i++) {
    const row = matrix[i];
    if (!row) continue;
    const x = v[i]!;
    for (let j = 0; j < dim; j++) out[j]! += x * row[j]!;
  }
  return normalize(out);
}

export const cosine = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
};

/**
 * For every head that is not yet confirmed (and not ignored), find the cast member whose tagged heads it matches best.
 * Two page priors are added to the similarity: the largest head on a page gets `largestBoost` (the hero is often the biggest head),
 * and a head loses `pagePenalty` for a cast member when a better head on the same page matches that member (or the author has already
 * tagged that member on the page), because a character usually appears once per page.
 * A cast member is suggested only when the final score is at least `min` and ahead of the next one by `margin`.
 */
export function suggestCast(heads: CastHead[], opts: { min: number; margin: number; projection?: number[][] | null; largestBoost?: number; pagePenalty?: number }): Suggestion[] {
  const boost = opts.largestBoost ?? 0, penalty = opts.pagePenalty ?? 0;
  const emb = new Map(heads.map((h) => [h.id, project(h.embedding, opts.projection)]));
  const seeds = heads.filter((h) => h.castId);
  const castIds = [...new Set(seeds.map((s) => s.castId!))];

  const largest = new Set<string>();
  const byPage = new Map<string, CastHead[]>();
  for (const h of heads) if (h.pageId) byPage.set(h.pageId, [...(byPage.get(h.pageId) ?? []), h]);
  for (const list of byPage.values()) {
    const top = list.reduce((a, b) => ((b.area ?? 0) > (a.area ?? 0) ? b : a));
    if ((top.area ?? 0) > 0) largest.add(top.id);
  }

  const open = heads.filter((h) => !h.castId && !h.ignored);
  // sim[castId][headId] = best similarity of the head to that cast member's tagged heads, plus the page boost
  const score = new Map<string, Map<string, number>>();
  for (const c of castIds) {
    const mine = seeds.filter((s) => s.castId === c);
    const m = new Map<string, number>();
    for (const h of open) {
      let sim = -2;
      for (const s of mine) sim = Math.max(sim, cosine(emb.get(h.id)!, emb.get(s.id)!));
      m.set(h.id, sim + (largest.has(h.id) ? boost : 0));
    }
    // one per page: demote everything on a page that already has this cast member, or that is not the page's best match for them
    const confirmedPages = new Set(mine.map((s) => s.pageId).filter(Boolean));
    for (const list of byPage.values()) {
      const cand = list.filter((h) => m.has(h.id));
      if (!cand.length) continue;
      const best = cand.reduce((a, b) => (m.get(b.id)! > m.get(a.id)! ? b : a));
      for (const h of cand) if (confirmedPages.has(h.pageId!) || h.id !== best.id) m.set(h.id, m.get(h.id)! - penalty);
    }
    score.set(c, m);
  }

  const out: Suggestion[] = [];
  for (const h of open) {
    const ranked = castIds.map((c) => [c, score.get(c)!.get(h.id)!] as const).sort((a, b) => b[1] - a[1]);
    const top = ranked[0];
    const runnerUp = ranked[1]?.[1] ?? -1;
    const ok = top && top[1] >= opts.min && top[1] - runnerUp >= opts.margin;
    out.push({ headId: h.id, castId: ok ? top[0] : null, score: top?.[1] ?? 0, runnerUp });
  }
  return out;
}

export type AgeStageName = "child" | "teen" | "adult";

/** Which age sheet to use for a variant, from its age in years. Boundaries come from Settings. */
export function stageForAge(years: number | null | undefined, opts: { childMaxYears: number; teenMaxYears: number }): AgeStageName | null {
  if (years == null) return null;
  return years <= opts.childMaxYears ? "child" : years <= opts.teenMaxYears ? "teen" : "adult";
}
