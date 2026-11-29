/**
 * Colour drift match. An image model returns the whole crop a little lighter, darker or warmer than it was, even where it
 * was asked to change nothing. Inside the mask that drift sits next to untouched original pixels, so wherever the mask
 * edge crosses a plain area (sky, a wall) it shows as a halo. Here the drift is measured where the model should have
 * changed nothing (outside the mask, ignoring pixels it clearly redrew), smoothed into a slowly varying colour field and
 * taken back out of the model output inside the mask. Pixels outside the mask are never written.
 */
export interface DriftSettings {
  driftMatch: boolean;
  /** Smoothing of the drift field, in crop pixels: larger follows only broad drift. */
  driftSigmaPx: number;
  /** Outside pixels differing more than this (0-255, mean of RGB) are content the model redrew, not drift, and are ignored. */
  driftOutlier: number;
  /** The largest correction per channel (0-255). */
  driftMaxShift: number;
}

export interface DriftMatch {
  /** Mean correction applied inside the mask, per RGB channel. */
  meanShift: [number, number, number];
  refPixels: number;
}

function blurGrid(g: Float64Array, gw: number, gh: number, sigma: number): Float64Array {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float64Array(2 * r + 1);
  for (let i = -r; i <= r; i++) k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  const tmp = new Float64Array(g.length), out = new Float64Array(g.length);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) { const xx = x + i; if (xx >= 0 && xx < gw) s += g[y * gw + xx]! * k[i + r]!; }
    tmp[y * gw + x] = s;
  }
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) { const yy = y + i; if (yy >= 0 && yy < gh) s += tmp[yy * gw + x]! * k[i + r]!; }
    out[y * gw + x] = s;
  }
  return out;
}

/** Corrects `out` (RGB, crop size) in place inside the mask `cm`; `orig` is the original crop with `origChannels`. */
export function matchDrift(out: Buffer, orig: Buffer, origChannels: number, cm: Uint8Array, w: number, h: number, s: DriftSettings): DriftMatch | null {
  if (!s.driftMatch) return null;
  const cell = Math.max(4, Math.round(s.driftSigmaPx / 3));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const num = [new Float64Array(gw * gh), new Float64Array(gw * gh), new Float64Array(gw * gh)];
  const den = new Float64Array(gw * gh);
  let ref = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (cm[i]) continue;
    const o = i * origChannels;
    const d0 = orig[o]! - out[i * 3]!, d1 = orig[o + 1]! - out[i * 3 + 1]!, d2 = orig[o + 2]! - out[i * 3 + 2]!;
    if ((Math.abs(d0) + Math.abs(d1) + Math.abs(d2)) / 3 > s.driftOutlier) continue;
    const g = Math.floor(y / cell) * gw + Math.floor(x / cell);
    num[0]![g]! += d0; num[1]![g]! += d1; num[2]![g]! += d2; den[g]! += 1;
    ref++;
  }
  if (!ref) return null;
  // Normalised convolution: the smoothed drift where it was measured, carried smoothly into the mask. A wide second
  // pass fills cells far from any measured pixel.
  const sig = s.driftSigmaPx / cell;
  const fields = [0, 1, 2].map(() => new Float64Array(gw * gh));
  const bd = blurGrid(den, gw, gh, sig), bdWide = blurGrid(den, gw, gh, sig * 4);
  for (let c = 0; c < 3; c++) {
    const bn = blurGrid(num[c]!, gw, gh, sig), bnWide = blurGrid(num[c]!, gw, gh, sig * 4);
    const global = num[c]!.reduce((a, v) => a + v, 0) / ref;
    for (let g = 0; g < gw * gh; g++) {
      const v = bd[g]! > 1e-3 ? bn[g]! / bd[g]! : bdWide[g]! > 1e-3 ? bnWide[g]! / bdWide[g]! : global;
      fields[c]![g] = Math.max(-s.driftMaxShift, Math.min(s.driftMaxShift, v));
    }
  }
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / cell - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(gh - 1, y0 + 1), fy = gy - y0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!cm[i]) continue;
      const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) / cell - 0.5));
      const x0 = Math.floor(gx), x1 = Math.min(gw - 1, x0 + 1), fx = gx - x0;
      for (let c = 0; c < 3; c++) {
        const f = fields[c]!;
        const v = (f[y0 * gw + x0]! * (1 - fx) + f[y0 * gw + x1]! * fx) * (1 - fy) + (f[y1 * gw + x0]! * (1 - fx) + f[y1 * gw + x1]! * fx) * fy;
        const p = out[i * 3 + c]! + v;
        out[i * 3 + c] = p < 0 ? 0 : p > 255 ? 255 : Math.round(p);
        sum[c]! += v;
      }
      n++;
    }
  }
  return { meanShift: sum.map((v) => (n ? v / n : 0)) as [number, number, number], refPixels: ref };
}
