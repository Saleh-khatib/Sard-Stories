// One-off: find the two ruled lines (thin, darker than the paper, gently sloped) above and below a text zone.
// For each column of the zone, finds the darkest thin row in the top and bottom bands, then fits a straight line.
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { binaryBBox, readMaskBinary } from "../src/pipeline/maskops";
const [pageP, maskP] = process.argv.slice(2) as [string, string];
const m = await readMaskBinary(await readFile(maskP), 128);
const b = binaryBBox(m.bin, m.width, m.height)!;
const pad = 60, L = b.left, T = b.top - pad, w = b.width, h = b.height + 2 * pad;
const g = await sharp(pageP).extract({ left: L, top: T, width: w, height: h }).greyscale().raw().toBuffer();
console.log("box", { L, T, w, h });
// Print a coarse brightness profile per column group to locate lines: rows where a thin dip (darker than ±6 rows) exists.
for (const cx of [60, 160, 260, 360, 460, 560]) {
  const dips: number[] = [];
  for (let y = 6; y < h - 6; y++) {
    let v = 0, a = 0; for (let x = cx - 10; x < cx + 10; x++) { v += g[y * w + x]!; a += (g[(y - 6) * w + x]! + g[(y + 6) * w + x]!) / 2; }
    if (a - v > 20 * 12) dips.push(y + T);
  }
  console.log("x", cx + L, "dips", dips.join(","));
}
