import type { EstimateSettings, OutputSize, Price } from "../settings/schema";

/**
 * Cost shown before spending, from the price table and the token assumptions in Settings.
 * Returns null when the model has no price, so the screen can say so instead of showing $0.00.
 */
export function imageCallCost(prices: Record<string, Price>, est: EstimateSettings, model: string, size: OutputSize): number | null {
  const p = prices[model];
  if (!p) return null;
  const out = size === "1K" ? est.outputTokens1K : size === "2K" ? est.outputTokens2K : est.outputTokens4K;
  return (est.inputTokensPerCall * p.inputPerM + out * p.outputImagePerM) / 1e6;
}

/** The M1 experiment: every scene with every model, versions each, plus the extra for sheets and judge calls. */
export function experimentCost(prices: Record<string, Price>, est: EstimateSettings, models: string[], scenes: number, versions: number, size: OutputSize = "1K"): { usd: number; unpriced: string[] } {
  let per = 0;
  const unpriced: string[] = [];
  for (const m of models) {
    const c = imageCallCost(prices, est, m, size);
    if (c === null) unpriced.push(m); else per += c;
  }
  return { usd: per * scenes * versions * (1 + est.experimentExtraPct / 100), unpriced };
}

/** What an order's estimate needs from Settings. */
export type OrderEstimateSettings = {
  prices: Record<string, Price>; estimate: EstimateSettings;
  models: { sceneEdit: string; characterSheet: string; visionJudge: string; featureCard: string };
  candidates: number; sheetSize: OutputSize; retryPct: number;
};

/**
 * Cost of an order before it runs: per personalised character, a feature card and one sheet per age stage its zones
 * use; per zone, the candidates at the output size its crop needs, each judged once; plus the retry allowance.
 * `unpriced` names models with no price (not counted), so the screen never shows a made-up $0.00.
 */
export function orderEstimate(people: { zones: { size: OutputSize }[]; ageStages: number }[], st: OrderEstimateSettings): { usd: number; zones: number; unpriced: string[] } {
  const unpriced = new Set<string>();
  const call = (model: string, size: OutputSize) => { const c = imageCallCost(st.prices, st.estimate, model, size); if (c === null) unpriced.add(model); return c ?? 0; };
  const text = (model: string) => { const p = st.prices[model]; if (!p) { unpriced.add(model); return 0; } return (st.estimate.inputTokensPerCall * p.inputPerM) / 1e6; };
  let usd = 0, zones = 0;
  for (const p of people) {
    usd += text(st.models.featureCard) + Math.max(1, p.ageStages) * call(st.models.characterSheet, st.sheetSize);
    for (const z of p.zones) { zones++; usd += st.candidates * (call(st.models.sceneEdit, z.size) + text(st.models.visionJudge)); }
  }
  return { usd: usd * (1 + st.retryPct / 100), zones, unpriced: [...unpriced] };
}
