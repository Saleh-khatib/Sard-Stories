import type { QaSettings } from "../settings/schema";
import type { RepairOpts } from "./composite";
import type { QaScores, Verdict } from "./verdict";

/**
 * Repair before retry. Many candidates fail QA only on things compositing can fix: the face's skin warmer than the
 * arms, a visible seam, a head crisper than the art. Such a candidate is composited again from the same model output
 * with stronger corrections and checked again, before a new image is paid for. A candidate whose drawing is wrong
 * (not the child, wrong pose or gaze, hair cut off, leftovers, extra faces, pixels outside the mask) is never repaired.
 */

const has = (text: string, words: string[]) => words.some((w) => w.trim() && text.includes(w.trim().toLowerCase()));

/** Whether a failed character candidate's problems are all ones a repair can fix. */
export function isRepairable(qa: QaScores | null, verdict: Verdict, t: QaSettings): boolean {
  if (!t.repairEnabled || verdict.pass || !qa) return false;
  if (!qa.outsideIdentical || qa.edgeSsim < t.edgeSsimMin) return false;
  const v = qa.vision;
  if (!v || v.extraFaces || v.likeness < t.repairMinLikeness) return false;
  const rel = qa.sharpnessBaseline > 0 ? qa.sharpnessRatio / qa.sharpnessBaseline : 1;
  if (rel < t.sharpnessRelMin) return false; // too soft: compositing only ever softens
  const seam = qa.seamDelta > t.seamDeltaMax;
  const complaint = [v.reason, ...v.artifacts].join(" ").toLowerCase();
  if (has(complaint, t.repairBlockWords)) return false;
  const judgeFailed = !v.pass || v.overall < t.visionScoreMin;
  // The judge's complaint must name something fixable; a bare low score with no fixable word is a drawing problem.
  if (judgeFailed && !has(complaint, t.repairWords)) return false;
  return seam || judgeFailed;
}

export function repairOpts(t: QaSettings): RepairOpts {
  return {
    featherMul: t.repairFeatherMul,
    sharpTarget: t.repairSharpTarget,
    bodySkin: t.repairBodySkin ? { ringPx: t.repairBodySkinRingPx, strength: t.repairBodySkinStrength, maxShift: t.repairBodySkinMaxShift, minPixels: t.repairBodySkinMinPixels } : null,
  };
}
