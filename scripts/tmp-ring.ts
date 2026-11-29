// One-off: mean lightness of model output minus original, by distance from the zone edge (negative = outside).
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { cropInstance } from "../src/pipeline/crop";
import { cropBinary, distanceToZero, invert, readMaskBinary } from "../src/pipeline/maskops";
const [pagePath, maskPath, rawPath] = process.argv.slice(2) as [string, string, string];
const page = await readFile(pagePath), mask = await readFile(maskPath);
const box = await cropInstance(page, mask, { paddingPct: 15, maskThreshold: 128 });
const o = await sharp(page).extract(box).removeAlpha().raw().toBuffer();
const r = await sharp(rawPath).removeAlpha().resize(box.width, box.height, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
const m = await readMaskBinary(mask, 128); const cm = cropBinary(m.bin, m.width, box);
const dIn = distanceToZero(cm, box.width, box.height), dOut = distanceToZero(invert(cm), box.width, box.height);
const sum = new Map<number, [number, number]>();
for (let i = 0; i < cm.length; i++) {
  const d = cm[i] ? Math.round(dIn[i]!) : -Math.round(dOut[i]!);
  if (d < -30 || d > 40) continue;
  const diff = (r[i*3]! + r[i*3+1]! + r[i*3+2]! - o[i*3]! - o[i*3+1]! - o[i*3+2]!) / 3;
  if (Math.abs(diff) > 25) continue;
  const s = sum.get(d) ?? [0, 0]; s[0] += diff; s[1]++; sum.set(d, s);
}
console.log([...sum].sort((a, b) => a[0] - b[0]).filter(([d]) => d % 2 === 0).map(([d, [s, n]]) => `${d}:${(s / n).toFixed(1)}`).join(" "));
process.exit(0);
