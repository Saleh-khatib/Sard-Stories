import type { MaskingSettings } from "../settings/schema";

/**
 * Skin-tone matching for a replaced head. The model paints the new face from the child's sheet or photo, often in
 * their own daylight complexion, while the body around it (neck, arms, hands) keeps the original character's skin in
 * the scene's light. This shifts the new head's skin, inside the mask only, towards the original character's skin.
 *
 * The shift is the median CIELAB difference between the original and the new skin at the same pixels, applied with
 * a weight that is high on skin-coloured pixels and falls to zero on hair, eyes and background, so only skin moves.
 */

export type Lab = [number, number, number];

export interface SkinMatch {
  /** The L, a, b shift applied at full weight, or null when there was too little skin to compare. */
  shift: Lab | null;
  /** Paired skin pixels the shift was measured on. */
  refPixels: number;
  newPixels: number;
}

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (v: number) => {
  const c = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  const x = Math.round(c * 255);
  return x < 0 ? 0 : x > 255 ? 255 : x;
};
const LIN = Array.from({ length: 256 }, (_, i) => toLinear(i));
const XN = 0.95047, YN = 1, ZN = 1.08883;
const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
const fi = (t: number) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));

export function rgbToLab(r: number, g: number, b: number): Lab {
  const R = LIN[r]!, G = LIN[g]!, B = LIN[b]!;
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / XN;
  const y = (0.2126729 * R + 0.7151522 * G + 0.072175 * B) / YN;
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / ZN;
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const x = fi(fx) * XN, y = fi(fy) * YN, z = fi(fz) * ZN;
  const R = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const G = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const B = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return [toSrgb(R), toSrgb(G), toSrgb(B)];
}

type SkinRule = Pick<MaskingSettings, "skinYMin" | "skinCbMin" | "skinCbMax" | "skinCrMin" | "skinCrMax">;

/** Classic YCbCr skin box (works for painted skin too); the limits come from Settings. */
export function isSkin(r: number, g: number, b: number, s: SkinRule): boolean {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  if (y < s.skinYMin) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= s.skinCbMin && cb <= s.skinCbMax && cr >= s.skinCrMin && cr <= s.skinCrMax;
}

function median(v: number[]): number {
  const a = Float64Array.from(v).sort();
  return a[a.length >> 1]!;
}

/**
 * Shifts `out` (the model output resized to the crop, 3 channels, modified in place) inside the mask `cm` towards the
 * original character's skin in `origCrop`. The shift is measured on paired pixels: inside the mask, skin in both the
 * original and the new head, and changed by at least skinMinDeltaE, so it compares the old face with the new face at
 * the same place while unchanged background (a golden sky reads as skin too) drops out.
 */
export function matchSkinTone(out: Buffer, origCrop: Buffer, origChannels: number, cm: Uint8Array, n: number, s: MaskingSettings): SkinMatch {
  const d: number[][] = [[], [], []];
  const neu: number[][] = [[], [], []];
  for (let i = 0; i < n; i++) {
    if (!cm[i]) continue;
    const o = i * origChannels;
    const r0 = origCrop[o]!, g0 = origCrop[o + 1]!, b0 = origCrop[o + 2]!;
    const r1 = out[i * 3]!, g1 = out[i * 3 + 1]!, b1 = out[i * 3 + 2]!;
    if (!isSkin(r0, g0, b0, s) || !isSkin(r1, g1, b1, s)) continue;
    const a = rgbToLab(r0, g0, b0), b = rgbToLab(r1, g1, b1);
    if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < s.skinMinDeltaE) continue;
    for (let c = 0; c < 3; c++) {
      d[c]!.push(a[c]! - b[c]!);
      neu[c]!.push(b[c]!);
    }
  }
  const pairs = d[0]!.length;
  if (pairs < s.skinMinPixels) return { shift: null, refPixels: pairs, newPixels: pairs };

  const dm = d.map(median) as Lab;
  const nm = neu.map(median) as Lab;
  const lim = (v: number, m: number) => Math.max(-m, Math.min(m, v));
  const shift: Lab = [lim(dm[0] * s.skinLightnessStrength, s.skinMaxShiftL), lim(dm[1] * s.skinStrength, s.skinMaxShiftAB), lim(dm[2] * s.skinStrength, s.skinMaxShiftAB)];
  if (shift.every((v) => Math.abs(v) < 0.5)) return { shift, refPixels: pairs, newPixels: pairs };

  applySkinShift(out, origCrop, origChannels, cm, n, shift, nm, s);
  return { shift, refPixels: pairs, newPixels: pairs };
}

/**
 * Moves the new skin inside the mask by `shift` (L, a, b), weighted by how close each pixel is to the new skin colour
 * `nm` and by how much the model changed it, so hair, eyes and kept background stay as they are.
 */
export function applySkinShift(out: Buffer, origCrop: Buffer, origChannels: number, cm: Uint8Array, n: number, shift: Lab, nm: Lab, s: MaskingSettings): void {
  const sig2 = 2 * s.skinSigmaAB * s.skinSigmaAB;
  for (let i = 0; i < n; i++) {
    if (!cm[i]) continue;
    const [L, A, B] = rgbToLab(out[i * 3]!, out[i * 3 + 1]!, out[i * 3 + 2]!);
    // Only what the model repainted moves: a pixel still matching the original page (background kept as it was) stays.
    const o = i * origChannels;
    const [L0, A0, B0] = rgbToLab(origCrop[o]!, origCrop[o + 1]!, origCrop[o + 2]!);
    const changed = Math.min(1, Math.max(0, (Math.hypot(L - L0, A - A0, B - B0) - s.skinMinDeltaE) / (2 * s.skinMinDeltaE || 1)));
    if (changed === 0) continue;
    // Weight: how close this pixel's colour is to the new skin (a, b and lightness), so hair, eyes and background stay.
    const dAb = (A - nm[1]) ** 2 + (B - nm[2]) ** 2;
    const dL = Math.max(0, Math.abs(L - nm[0]) - 20) ** 2;
    const w = changed * Math.exp(-(dAb + dL) / sig2);
    if (w < 0.01) continue;
    const [nr, ng, nb] = labToRgb(L + shift[0] * w, A + shift[1] * w, B + shift[2] * w);
    out[i * 3] = nr;
    out[i * 3 + 1] = ng;
    out[i * 3 + 2] = nb;
  }
}

export interface BodySkinRule {
  strength: number;
  maxShift: number;
  minPixels: number;
}

/**
 * Repair: matches the new face's skin to the character's own skin that stays on the page (neck, arms, hands around
 * the zone), which is what a reader compares it with. `nearOutside` selects the original pixels outside the mask to
 * read body skin from. Changes `out` inside the mask only. Returns null when there is too little skin on either side.
 */
export function matchBodySkin(out: Buffer, origCrop: Buffer, origChannels: number, cm: Uint8Array, n: number, nearOutside: (i: number) => boolean, s: MaskingSettings, r: BodySkinRule): SkinMatch | null {
  const body: number[][] = [[], [], []];
  const neu: number[][] = [[], [], []];
  for (let i = 0; i < n; i++) {
    const o = i * origChannels;
    const r0 = origCrop[o]!, g0 = origCrop[o + 1]!, b0 = origCrop[o + 2]!;
    if (!cm[i]) {
      if (!nearOutside(i) || !isSkin(r0, g0, b0, s)) continue;
      const lab = rgbToLab(r0, g0, b0);
      for (let c = 0; c < 3; c++) body[c]!.push(lab[c]!);
      continue;
    }
    const r1 = out[i * 3]!, g1 = out[i * 3 + 1]!, b1 = out[i * 3 + 2]!;
    if (!isSkin(r1, g1, b1, s)) continue;
    const a = rgbToLab(r0, g0, b0), b = rgbToLab(r1, g1, b1);
    // Only skin the model painted: unchanged pixels are the old page and already match.
    if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < s.skinMinDeltaE) continue;
    for (let c = 0; c < 3; c++) neu[c]!.push(b[c]!);
  }
  if (body[0]!.length < r.minPixels || neu[0]!.length < r.minPixels) return null;
  const bm = body.map(median) as Lab;
  const nm = neu.map(median) as Lab;
  const lim = (v: number) => Math.max(-r.maxShift, Math.min(r.maxShift, v));
  const shift: Lab = [lim((bm[0] - nm[0]) * r.strength), lim((bm[1] - nm[1]) * r.strength), lim((bm[2] - nm[2]) * r.strength)];
  if (shift.some((v) => Math.abs(v) >= 0.5)) applySkinShift(out, origCrop, origChannels, cm, n, shift, nm, s);
  return { shift, refPixels: body[0]!.length, newPixels: neu[0]!.length };
}
