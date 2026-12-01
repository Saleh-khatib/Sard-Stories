// One-off: a ChatGPT kit for a leftover region (old hair past the first crop), cut from an earlier pass's page.
// The red outline is an ellipse round REGION (page px) instead of the head zone; mask.png is that ellipse.
// Usage: PAGE=<pass page png> BOX=l,t,side REGION=x0,y0,x1,y1 tsx scripts/tmp-chatgpt-kit-region.ts <oldKitDir> <newKitDir> "<prompt>"
import { copyFileSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const [oldKit, newKit, prompt] = process.argv.slice(2) as [string, string, string];
const info = JSON.parse(await readFile(join(oldKit, "info.json"), "utf8"));
const [l, t, s] = process.env.BOX!.split(",").map(Number) as [number, number, number];
const [rx0, ry0, rx1, ry1] = process.env.REGION!.split(",").map(Number) as [number, number, number, number];
const box = { left: l, top: t, width: s, height: s };
const page = await readFile(process.env.PAGE!);
mkdirSync(newKit, { recursive: true });
await sharp(page).extract(box).removeAlpha().png().toFile(join(newKit, "1-original-crop.png"));
const zc = Buffer.alloc(s * s), cx = (rx0 + rx1) / 2 - l, cy = (ry0 + ry1) / 2 - t, ax = (rx1 - rx0) / 2, ay = (ry1 - ry0) / 2;
for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (((x - cx) / ax) ** 2 + ((y - cy) / ay) ** 2 <= 1) zc[y * s + x] = 255;
await writeFile(join(newKit, "mask.png"), await sharp(zc, { raw: { width: s, height: s, channels: 1 } }).png().toBuffer());
const crop = await sharp(page).extract(box).removeAlpha().raw().toBuffer();
const lw = Math.max(2, Math.round(s / 250));
for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
  if (!zc[y * s + x]) continue;
  let edge = false;
  for (let d = 1; d <= lw && !edge; d++) for (const [ax2, ay2] of [[d, 0], [-d, 0], [0, d], [0, -d]] as const) { const xx = x + ax2, yy = y + ay2; if (xx < 0 || yy < 0 || xx >= s || yy >= s || !zc[yy * s + xx]) { edge = true; break; } }
  if (edge) { const i = y * s + x; crop[i * 3] = 255; crop[i * 3 + 1] = 0; crop[i * 3 + 2] = 0; }
}
await sharp(crop, { raw: { width: s, height: s, channels: 3 } }).png().toFile(join(newKit, "2-outlined-crop.png"));
copyFileSync(join(oldKit, "3-character-sheet.png"), join(newKit, "3-character-sheet.png"));
await writeFile(join(newKit, "prompt.txt"), prompt + "\n");
await writeFile(join(newKit, "info.json"), JSON.stringify({ ...info, box: { ...box, ratio: "1:1" }, region: { x0: rx0, y0: ry0, x1: rx1, y1: ry1 }, basePage: process.env.PAGE }, null, 1));
console.log(JSON.stringify({ newKit, box }));
