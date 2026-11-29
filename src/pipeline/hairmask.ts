import sharp from "sharp";
import { binaryBBox, readMaskBinary } from "./maskops";

export interface HairGrowSettings {
  longHairWords: string[];
  hairGrowDownPct: number;
  hairGrowSidePct: number;
  maskThreshold: number;
  /** A page whose outer border varies less than this (std dev, 0-255) is plain paper around a framed picture. */
  hairGrowPaperMaxStd: number;
  /** On such a page, pixels within this distance (RGB, 0-255) of the paper colour are never grown into. */
  hairGrowPaperDistance: number;
}

/** The paper colour of a page whose outer border is plain (a framed portrait, a vignette), or null for full-bleed art. */
export async function paperColour(page: Buffer, maxStd: number): Promise<[number, number, number] | null> {
  const { data, info } = await sharp(page).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const band = Math.max(1, Math.round(Math.min(w, h) * 0.02));
  const sum = [0, 0, 0], sq = [0, 0, 0];
  let n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    if (x >= band && x < w - band && y >= band && y < h - band) continue;
    const i = (y * w + x) * 3;
    for (let c = 0; c < 3; c++) { const v = data[i + c]!; sum[c]! += v; sq[c]! += v * v; }
    n++;
  }
  const mean = sum.map((v) => v / n) as [number, number, number];
  const std = Math.max(...sq.map((v, c) => Math.sqrt(Math.max(0, v / n - mean[c]! ** 2))));
  return std <= maxStd ? mean : null;
}

/** True when a feature card's hair style names long hair (any of the Settings words, whole words, any case). */
export function isLongHair(hairStyle: string | undefined | null, words: string[]): boolean {
  if (!hairStyle) return false;
  const s = hairStyle.toLowerCase();
  return words.some((w) => w.trim() && new RegExp(`\\b${w.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(s));
}

/**
 * A head zone grown to hold long hair: the zone plus a rounded, squarish shape (|x|³ + y² ≤ 1, so it stays wide down to the shoulders) hanging from the middle of the head down to
 * `hairGrowDownPct` of the zone's height below it, `hairGrowSidePct` wider on each side. Pixels of the other zones on the
 * page are never added. On a page with a plain paper border (a framed portrait) the zone is also kept inside the picture:
 * the paper margin and anything on it (a logo) are taken out, even where the drawn zone covered them. Returns null when nothing would grow.
 */
export async function growHairMask(mask: Buffer, others: Buffer[], s: HairGrowSettings, page?: Buffer): Promise<Buffer | null> {
  if (s.hairGrowDownPct <= 0) return null;
  const { bin, width, height } = await readMaskBinary(mask, s.maskThreshold);
  const box = binaryBBox(bin, width, height);
  if (!box) return null;
  const blocked = new Uint8Array(bin.length);
  for (const o of others) {
    const m = await readMaskBinary(o, s.maskThreshold);
    if (m.width !== width || m.height !== height) continue;
    for (let i = 0; i < blocked.length; i++) if (m.bin[i]) blocked[i] = 1;
  }
  const paper = page ? await paperColour(page, s.hairGrowPaperMaxStd) : null;
  // On a framed page: pixels the zone may keep (the picture, and paper-coloured spots enclosed in it). The paper margin
  // and anything else on it (a logo) are taken out even of the drawn zone, so new hair never hangs over the frame.
  let keep: Uint8Array | null = null;
  if (page && paper) {
    const { data, info } = await sharp(page).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.width === width && info.height === height) {
      const d2 = s.hairGrowPaperDistance ** 2;
      const isPaper = new Uint8Array(bin.length);
      for (let i = 0; i < blocked.length; i++) {
        const dr = data[i * 3]! - paper[0], dg = data[i * 3 + 1]! - paper[1], db = data[i * 3 + 2]! - paper[2];
        if (dr * dr + dg * dg + db * db <= d2) isPaper[i] = 1;
      }
      // The picture the head sits in: non-paper pixels reached from the head's centre without crossing paper. A logo or
      // another picture beside it on the paper is not part of it, even where the head zone touches it.
      const picture = new Uint8Array(bin.length);
      const seed = Math.round(box.top + box.height / 2) * width + Math.round(box.left + box.width / 2);
      const st = isPaper[seed] ? [] : [seed];
      if (st.length) picture[seed] = 1;
      while (st.length) {
        const i = st.pop()!;
        const x = i % width;
        for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
          if (j < 0 || j >= bin.length || picture[j] || isPaper[j]) continue;
          picture[j] = 1; st.push(j);
        }
      }
      for (let i = 0; i < blocked.length; i++) if (!picture[i]) blocked[i] = 1;
      // The margin: paper reached from the page border.
      const margin = new Uint8Array(bin.length);
      const ms: number[] = [];
      const push = (i: number) => { if (isPaper[i] && !margin[i]) { margin[i] = 1; ms.push(i); } };
      for (let x = 0; x < width; x++) { push(x); push((height - 1) * width + x); }
      for (let y = 0; y < height; y++) { push(y * width); push(y * width + width - 1); }
      while (ms.length) {
        const i = ms.pop()!;
        const x = i % width;
        for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) if (j >= 0 && j < bin.length) push(j);
      }
      keep = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) keep[i] = picture[i] || (isPaper[i] && !margin[i]) ? 1 : 0;
    }
  }
  const cx = box.left + box.width / 2;
  const rx = (box.width / 2) * (1 + (2 * s.hairGrowSidePct) / 100);
  const top = box.top + box.height / 2;
  const ry = box.top + box.height + (box.height * s.hairGrowDownPct) / 100 - top;
  const cand = new Uint8Array(bin.length);
  const y0 = Math.max(0, Math.floor(top)), y1 = Math.min(height - 1, Math.ceil(top + ry));
  const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(width - 1, Math.ceil(cx + rx));
  for (let y = y0; y <= y1; y++) {
    const dy = (y - top) / ry;
    for (let x = x0; x <= x1; x++) {
      const dx = (x - cx) / rx;
      const i = y * width + x;
      if (Math.abs(dx) ** 3 + dy * dy <= 1 && !bin[i] && !blocked[i]) cand[i] = 1;
    }
  }
  // Only growth that touches the head counts: hair never jumps over the paper onto a logo or a frame.
  const out = new Uint8Array(bin);
  const stack: number[] = [];
  for (let i = 0; i < bin.length; i++) if (bin[i]) stack.push(i);
  let added = 0;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width;
    for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (j < 0 || j >= bin.length || !cand[j] || out[j]) continue;
      out[j] = 1; added++; stack.push(j);
    }
  }
  let removed = 0;
  if (keep) for (let i = 0; i < out.length; i++) if (out[i] && !keep[i]) { out[i] = 0; removed++; }
  if (!added && !removed) return null;
  const px = Buffer.alloc(out.length);
  for (let i = 0; i < out.length; i++) px[i] = out[i] ? 255 : 0;
  return sharp(px, { raw: { width, height, channels: 1 } }).png().toBuffer();
}
