// One-off: re-composites one kept candidate with compositing steps switched off, and measures the step at the zone edge.
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { openDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
import { cropInstance } from "../src/pipeline/crop";
import { composite } from "../src/pipeline/composite";
import { cropBinary, distanceToZero, invert, readMaskBinary } from "../src/pipeline/maskops";
const [pagePath, maskPath, rawPath, outPrefix] = process.argv.slice(2) as [string, string, string, string];
const s = await loadSettings(openDb().db);
const page = await readFile(pagePath), mask = await readFile(maskPath), raw = await readFile(rawPath);
const box = await cropInstance(page, mask, { paddingPct: s.masking.cropPaddingPct, maskThreshold: s.masking.maskThreshold });
const m = await readMaskBinary(mask, 128); const cm = cropBinary(m.bin, m.width, box);
const dIn = distanceToZero(cm, box.width, box.height), dOut = distanceToZero(invert(cm), box.width, box.height);
const variants: Record<string, Partial<typeof s.masking>> = { all: {}, noDrift: { driftMatch: false }, noSeam: { seamColorMatch: false }, noSkin: { skinToneMatch: false }, noSharp: { sharpnessMatch: false }, none: { seamColorMatch: false, skinToneMatch: false, sharpnessMatch: false } };
for (const [k, v] of Object.entries(variants)) {
  const c = await composite(page, raw, mask, box, { ...s, masking: { ...s.masking, ...v } }, { matchSkin: true });
  if (!c.ok) { console.log(k, c.reason); continue; }
  const { data, info } = await sharp(c.image).extract(box).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  // Edge step: mean |inside ring (dIn 10..20) - outside ring (dOut 1..10)| per local 32px block.
  const bs = 32; let tot = 0, cnt = 0;
  for (let by = 0; by < info.height; by += bs) for (let bx = 0; bx < info.width; bx += bs) {
    const a = [0, 0, 0], b = [0, 0, 0]; let na = 0, nb = 0;
    for (let y = by; y < Math.min(by + bs, info.height); y++) for (let x = bx; x < Math.min(bx + bs, info.width); x++) {
      const i = y * info.width + x;
      if (cm[i] && dIn[i]! >= 10 && dIn[i]! <= 20) { for (let ch = 0; ch < 3; ch++) a[ch]! += data[i * 3 + ch]!; na++; }
      else if (!cm[i] && dOut[i]! >= 1 && dOut[i]! <= 10) { for (let ch = 0; ch < 3; ch++) b[ch]! += data[i * 3 + ch]!; nb++; }
    }
    if (na > 20 && nb > 20) { tot += Math.abs(a.reduce((p, v) => p + v, 0) / na / 3 - b.reduce((p, v) => p + v, 0) / nb / 3); cnt++; }
  }
  console.log(k, "edge step", (tot / cnt).toFixed(2), "seam", c.seamShift?.map((x) => x.toFixed(1)).join(","), "skin", c.skin?.shift?.map((x) => x.toFixed(1)).join(","));
  await sharp(c.image).extract(box).resize(700).png().toFile(`${outPrefix}-${k}.png`);
}
process.exit(0);
