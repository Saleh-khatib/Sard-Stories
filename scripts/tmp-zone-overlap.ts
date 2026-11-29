// One-off: colour each zone mask over a page and mark where masks overlap. usage: PAGE OUT mask1 mask2 ...
import sharp from "sharp";
const [page, outPath, ...masks] = process.argv.slice(2) as [string, string, ...string[]];
const base = sharp(page); const { width: W, height: H } = await base.metadata();
const img = await base.removeAlpha().raw().toBuffer();
const cols = [[255, 60, 60], [60, 140, 255], [40, 200, 80]];
const ms = await Promise.all(masks.map((m) => sharp(m).resize(W, H).extractChannel(0).raw().toBuffer()));
const cnt = new Uint8Array(W! * H!);
for (let i = 0; i < W! * H!; i++) {
  let k = 0, r = 0, g = 0, b = 0;
  ms.forEach((m, j) => { if (m[i]! > 127) { k++; r += cols[j]![0]!; g += cols[j]![1]!; b += cols[j]![2]!; } });
  cnt[i] = k;
  const o = i * 3;
  if (k >= 2) { img[o] = 255; img[o + 1] = 230; img[o + 2] = 0; }
  else if (k === 1) { img[o] = (img[o]! + r) / 2; img[o + 1] = (img[o + 1]! + g) / 2; img[o + 2] = (img[o + 2]! + b) / 2; }
}
const pairs: Record<string, number> = {};
for (let i = 0; i < W! * H!; i++) if (cnt[i]! >= 2) { const ids = ms.map((m, j) => (m[i]! > 127 ? j : -1)).filter((j) => j >= 0).join("+"); pairs[ids] = (pairs[ids] ?? 0) + 1; }
ms.forEach((m, j) => { let n = 0; for (const v of m) if (v > 127) n++; console.log(`mask ${j}: ${n} px`); });
console.log("overlaps", pairs);
await sharp(img, { raw: { width: W!, height: H!, channels: 3 } }).resize(Number(process.env.OUTW ?? 1600)).jpeg({ quality: 88 }).toFile(outPath);
