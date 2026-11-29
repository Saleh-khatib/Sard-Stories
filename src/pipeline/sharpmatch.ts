import sharp from "sharp";
import type { MaskingSettings } from "../settings/schema";

/**
 * Sharpness match for a replaced head. The model paints the new face crisp and detailed, while a soft or painterly
 * page around it has far less fine detail, so the head reads as pasted on. This measures fine detail (variance of the
 * Laplacian) inside the mask on the new head and on the original character at the same place, and when the new head
 * is much sharper it softens it with the smallest Gaussian blur that brings it in line. Only the model output is
 * changed, and only what lies inside the mask is used later, so pixels outside the mask stay untouched.
 */

export interface SharpMatch {
  /** Fine detail of the original character and of the new head, inside the mask. */
  origDetail: number;
  newDetail: number;
  /** The blur applied (sigma in pixels), or null when none was needed. */
  sigma: number | null;
  /** New detail over original detail after the step. */
  ratioAfter: number;
}

type SharpSettings = Pick<MaskingSettings, "sharpnessMatchMaxRatio" | "sharpnessMatchTarget" | "sharpnessMatchMaxSigma">;

/** Variance of a 4-neighbour Laplacian on luma, over pixels where `use` is set and all neighbours are in the image. */
export function detailInside(rgb: Buffer, channels: number, w: number, h: number, use: Uint8Array): number {
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * channels;
    L[i] = 0.299 * (rgb[o] as number) + 0.587 * (rgb[o + 1] as number) + 0.114 * (rgb[o + 2] as number);
  }
  let n = 0, s = 0, s2 = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!use[i]) continue;
      const v = 4 * (L[i] as number) - (L[i - 1] as number) - (L[i + 1] as number) - (L[i - w] as number) - (L[i + w] as number);
      n++; s += v; s2 += v * v;
    }
  }
  if (n < 2) return 0;
  const mean = s / n;
  return s2 / n - mean * mean;
}

/**
 * Softens `out` (3 channels, the model output resized to the crop; modified in place) when its detail inside the mask
 * is more than `sharpnessMatchMaxRatio` times the original's, aiming for `sharpnessMatchTarget`.
 */
export async function matchSharpness(out: Buffer, origCrop: Buffer, origChannels: number, cm: Uint8Array, w: number, h: number, s: SharpSettings): Promise<SharpMatch> {
  const origDetail = detailInside(origCrop, origChannels, w, h, cm);
  const newDetail = detailInside(out, 3, w, h, cm);
  if (origDetail <= 0 || newDetail / origDetail <= s.sharpnessMatchMaxRatio) {
    return { origDetail, newDetail, sigma: null, ratioAfter: origDetail > 0 ? newDetail / origDetail : 0 };
  }
  const blurred = async (sigma: number) => sharp(out, { raw: { width: w, height: h, channels: 3 } }).blur(sigma).raw().toBuffer();
  // The smallest sigma (within the limit) whose result is at or below the target; bisection, detail falls as sigma grows.
  let lo = 0.3, hi = s.sharpnessMatchMaxSigma;
  let best = await blurred(hi), bestSigma = hi;
  if (detailInside(best, 3, w, h, cm) / origDetail <= s.sharpnessMatchTarget) {
    for (let k = 0; k < 7; k++) {
      const mid = (lo + hi) / 2;
      const b = await blurred(mid);
      if (detailInside(b, 3, w, h, cm) / origDetail <= s.sharpnessMatchTarget) { hi = mid; best = b; bestSigma = mid; } else lo = mid;
    }
  }
  best.copy(out);
  return { origDetail, newDetail, sigma: Math.round(bestSigma * 100) / 100, ratioAfter: detailInside(out, 3, w, h, cm) / origDetail };
}
