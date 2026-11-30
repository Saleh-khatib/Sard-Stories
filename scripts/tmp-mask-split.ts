// One-off: a shirt's name zone reaches down over the top of the number below it, so a narrower new number (1 for 26)
// leaves the old digit tops showing. Every name-mask pixel below a line drawn just under the name's letters moves to
// the number mask. Starts from <mask>.before-split.png when present (kept as the backup).
// usage: ORIGINAL NAME_MASK NUM_MASK X1 Y1 X2 Y2   (the line, in original pixels)
import { copyFile, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import sharp from "sharp";

const [orig, nameM, numM, ...l] = process.argv.slice(2) as [string, string, string, ...string[]];
const [x1, y1, x2, y2] = l.map(Number) as [number, number, number, number];
for (const f of [nameM, numM]) { const b = f.replace(/\.png$/, ".before-split.png"); if (!existsSync(b)) await copyFile(f, b); }
const read = async (f: string) => sharp(f.replace(/\.png$/, ".before-split.png")).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
const { width: W = 0, height: H = 0 } = await sharp(orig).metadata();
const name = (await read(nameM)).data, num = (await read(numM)).data;
let moved = 0;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const p = y * W + x;
  if (!name[p]) continue;
  const lineY = y1 + ((x - x1) * (y2 - y1)) / (x2 - x1);
  if (y > lineY) { num[p] = Math.max(num[p]!, name[p]!); name[p] = 0; moved++; }
}
console.log(`moved ${moved} px`);
for (const [buf, f] of [[name, nameM], [num, numM]] as const) {
  await sharp(buf, { raw: { width: W, height: H, channels: 1 } }).png().toFile(f + ".tmp.png");
  await copyFile(f + ".tmp.png", f);
  await unlink(f + ".tmp.png");
}
process.exit(0);
