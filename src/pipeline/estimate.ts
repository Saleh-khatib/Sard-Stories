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
