import sharp from "sharp";
import type { M1Settings } from "../settings/schema";
import {
  cropBinary,
  distanceToZero,
  invert,
  meanColor,
  rawToPng,
  readMaskBinary,
  readRaw,
} from "./maskops";
import type { CropBox } from "./crop";
import { matchDrift, type DriftMatch } from "./driftmatch";
import { matchSharpness, type SharpMatch } from "./sharpmatch";
import { matchBodySkin, matchSkinTone, type BodySkinRule, type SkinMatch } from "./skintone";

/** Stronger corrections for a repair (see repair.ts): a wider feather, more softening and a body-skin match. */
export interface RepairOpts {
  featherMul: number;
  sharpTarget: number;
  bodySkin: (BodySkinRule & { ringPx: number }) | null;
}

export type CompositeResult =
  | { ok: false; reason: string }
  | {
      ok: true;
      image: Buffer;
      scaled: boolean;
      scaleFactor: number;
      aspectErrorPct: number;
      seamShift: [number, number, number] | null;
      drift: DriftMatch | null;
      skin: SkinMatch | null;
      bodySkin: SkinMatch | null;
      sharp: SharpMatch | null;
    };

const smoothstep = (t: number) => t * t * (3 - 2 * t);
const clamp8 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/**
 * Pastes the model output into the original through a feathered mask.
 * The feather only reaches inwards, so pixels outside the mask are never touched.
 * With `matchSkin` (a replaced character) and Settings' skin-tone match on, the new head's skin is first shifted
 * towards the original character's skin (see skintone.ts), inside the mask only. Before that, with Settings' sharpness
 * match on, a head much crisper than the original is softened to the art's level of detail (see sharpmatch.ts).
 * Returns a new PNG; inputs are never modified.
 */
export async function composite(
  original: Buffer,
  modelOutput: Buffer,
  mask: Buffer,
  box: CropBox,
  settings: Pick<M1Settings, "masking" | "generation">,
  /** skinReference: the untouched page to read the original skin from, when `original` already holds other edits. */
  /** repair: the stronger corrections of a repair (only inside the mask, like everything here). */
  opts: { matchSkin?: boolean; skinReference?: Buffer; repair?: RepairOpts } = {},
): Promise<CompositeResult> {
  const { generation } = settings;
  const rep = opts.repair;
  const masking = rep ? { ...settings.masking, featherPx: settings.masking.featherPx * rep.featherMul, sharpnessMatchTarget: Math.min(settings.masking.sharpnessMatchTarget, rep.sharpTarget), sharpnessMatchMaxRatio: Math.min(settings.masking.sharpnessMatchMaxRatio, Math.max(1, rep.sharpTarget)) } : settings.masking;
  const orig = await readRaw(original);
  const outMeta = await sharp(modelOutput).metadata();
  const ow = outMeta.width ?? 0;
  const oh = outMeta.height ?? 0;

  if (ow < box.width || oh < box.height) {
    return { ok: false, reason: `model output ${ow}x${oh} is smaller than the crop ${box.width}x${box.height}` };
  }
  const aspectErrorPct = Math.abs(ow / oh / (box.width / box.height) - 1) * 100;
  if (aspectErrorPct > generation.maxAspectErrorPct) {
    return { ok: false, reason: `model output aspect ratio is off by ${aspectErrorPct.toFixed(1)}%` };
  }

  const m = await readMaskBinary(mask, masking.maskThreshold);
  if (m.width !== orig.width || m.height !== orig.height) {
    return { ok: false, reason: `mask ${m.width}x${m.height} does not match original ${orig.width}x${orig.height}` };
  }
  if (box.left + box.width > orig.width || box.top + box.height > orig.height) {
    return { ok: false, reason: "crop box is outside the original" };
  }

  const { width: w, height: h } = box;
  const scaled = ow !== w || oh !== h;
  const out = await sharp(modelOutput)
    .removeAlpha()
    .resize(w, h, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer();

  const cm = cropBinary(m.bin, orig.width, box);
  const dIn = distanceToZero(cm, w, h);
  const dOut = distanceToZero(invert(cm), w, h);
  const n = w * h;

  const origCrop = Buffer.alloc(n * orig.channels);
  for (let y = 0; y < h; y++) {
    const s = ((box.top + y) * orig.width + box.left) * orig.channels;
    orig.data.copy(origCrop, y * w * orig.channels, s, s + w * orig.channels);
  }

  // The model's colour drift is taken out first, so a plain area the mask edge crosses shows no halo (see driftmatch.ts).
  const drift = matchDrift(out, origCrop, orig.channels, cm, w, h, masking);

  let sharpRes: SharpMatch | null = null;
  if (opts.matchSkin && masking.sharpnessMatch) sharpRes = await matchSharpness(out, origCrop, orig.channels, cm, w, h, masking);

  let skin: SkinMatch | null = null;
  let bodySkin: SkinMatch | null = null;
  if (opts.matchSkin && (masking.skinToneMatch || rep?.bodySkin)) {
    let ref = origCrop, refChannels = orig.channels;
    if (opts.skinReference) {
      const r = await sharp(opts.skinReference).extract({ left: box.left, top: box.top, width: w, height: h }).raw().toBuffer({ resolveWithObject: true });
      ref = r.data;
      refChannels = r.info.channels;
    }
    if (masking.skinToneMatch) skin = matchSkinTone(out, ref, refChannels, cm, n, masking);
    // A repair then matches the face to the skin a reader compares it with: the character's own neck, arms and hands.
    if (rep?.bodySkin) {
      const reach = rep.bodySkin.ringPx;
      bodySkin = matchBodySkin(out, ref, refChannels, cm, n, (i) => (dOut[i] as number) <= reach, masking, rep.bodySkin);
    }
  }

  let seamShift: [number, number, number] | null = null;
  const shifted = Buffer.from(out);
  // A drift match already corrected the edge locally; the seam match is the single-colour fallback without it.
  if (masking.seamColorMatch && !drift) {
    const band = masking.seamBandPx;
    // The same pixels on both sides: the original ring just outside the mask against the model's drawing of that ring.
    // (Comparing with the model's pixels just inside the mask compared new hair with old sky and lit a halo.)
    const inRing = (i: number) => !cm[i] && (dOut[i] as number) <= band;
    const ring = meanColor(origCrop, orig.channels, inRing, n);
    const inner = meanColor(out, 3, inRing, n);
    if (ring && inner) {
      const lim = masking.seamMaxShift;
      const off = ring.map((v, c) => Math.max(-lim, Math.min(lim, v - (inner[c] as number)))) as [number, number, number];
      seamShift = off;
      for (let i = 0; i < n; i++) {
        if (!cm[i]) continue;
        const f = Math.max(0, 1 - (dIn[i] as number) / (band * 3));
        if (f === 0) continue;
        for (let c = 0; c < 3; c++) shifted[i * 3 + c] = clamp8((out[i * 3 + c] as number) + (off[c] as number) * f);
      }
    }
  }

  const result = Buffer.from(orig.data);
  const feather = masking.featherPx;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!cm[i]) continue;
      const a = feather > 0 ? smoothstep(Math.min(1, (dIn[i] as number) / feather)) : 1;
      if (a <= 0) continue;
      const dst = ((box.top + y) * orig.width + box.left + x) * orig.channels;
      for (let c = 0; c < 3; c++) {
        result[dst + c] = clamp8((shifted[i * 3 + c] as number) * a + (orig.data[dst + c] as number) * (1 - a));
      }
    }
  }

  return {
    ok: true,
    image: await rawToPng({ data: result, width: orig.width, height: orig.height, channels: orig.channels }),
    scaled,
    scaleFactor: w / ow,
    aspectErrorPct,
    seamShift,
    drift,
    skin,
    bodySkin,
    sharp: sharpRes,
  };
}
