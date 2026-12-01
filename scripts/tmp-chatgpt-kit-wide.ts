// One-off: a wider ChatGPT kit for a flagged zone whose first crop missed some of the old hair.
// Crops a generous square round the hero's head zone (F x its size, shifted DOWN for hair on the shoulders; at most
// MAX px so ChatGPT's output is only ever scaled down) and outlines the head zone in red. Writes 1-original-crop, 2-outlined-crop, 3-character-sheet, prompt.txt, mask.png, info.json.
// Usage: tsx scripts/tmp-chatgpt-kit-wide.ts <oldKitPageDir> <newKitPageDir>
import "dotenv/config";
import { copyFileSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { instances, scenes } from "../src/db/schema";

const [oldKit, newKit] = process.argv.slice(2) as [string, string];
const MAX = Number(process.env.MAX ?? 1150);
const info = JSON.parse(await readFile(join(oldKit, "info.json"), "utf8"));
const db = await getDb();
const [scene] = await db.select().from(scenes).where(eq(scenes.id, info.sceneId));
const insts = await db.select().from(instances).where(eq(instances.sceneId, info.sceneId));
const hero = insts.find((i) => i.id === info.instanceId)!;
const page = await readFile(scene!.originalPath);
const { width: PW = 0, height: PH = 0 } = await sharp(page).metadata();
const bin = async (p: string) => (await sharp(await readFile(p)).greyscale().raw().toBuffer()).map((v) => (v >= 128 ? 1 : 0));
const heroM = await bin(hero.maskPath);

let x0 = PW, y0 = PH, x1 = 0, y1 = 0;
for (let i = 0; i < PW * PH; i++) if (heroM[i]) { const x = i % PW, y = (i / PW) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
// a generous square round the head, shifted down so the curls over the shoulders and back are inside
const bw = x1 - x0 + 1, bh = y1 - y0 + 1, F = Number(process.env.F ?? 2.6), DOWN = Number(process.env.DOWN ?? 0.35);
let side = Math.round(Math.max(bw, bh) * F);
const fits = side <= MAX;
side = Math.min(side, MAX, PW, PH);
const cx = (x0 + x1) / 2 + Number(process.env.RIGHT ?? 0) * bw, cy = (y0 + y1) / 2 + DOWN * bh;
const box = { left: Math.round(Math.min(Math.max(0, cx - side / 2), PW - side)), top: Math.round(Math.min(Math.max(0, cy - side / 2), PH - side)), width: side, height: side };
const zone = heroM, n = bw * bh, zx0 = x0, zy0 = y0, zx1 = x1, zy1 = y1;
mkdirSync(newKit, { recursive: true });
await sharp(page).extract(box).removeAlpha().png().toFile(join(newKit, "1-original-crop.png"));
// zone as a crop mask (closed a little so it is one solid area)
const zc = Buffer.alloc(side * side);
for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) if (zone[(box.top + y) * PW + box.left + x]) zc[y * side + x] = 255;
await writeFile(join(newKit, "mask.png"), await sharp(zc, { raw: { width: side, height: side, channels: 1 } }).png().toBuffer());
// red outline of the zone (dilated 6 px, edge only)
const blurred = zc; // the head zone itself (one channel, handled here, not by sharp)
const crop = await sharp(page).extract(box).removeAlpha().raw().toBuffer();
const lw = Math.max(2, Math.round(side / 250));
for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
  const i = y * side + x, on = blurred[i]! > 20;
  let edge = false;
  if (on) for (let d = 1; d <= lw && !edge; d++) for (const [ax, ay] of [[d, 0], [-d, 0], [0, d], [0, -d]] as const) { const xx = x + ax, yy = y + ay; if (xx < 0 || yy < 0 || xx >= side || yy >= side || blurred[yy * side + xx]! <= 127) { edge = true; break; } }
  if (edge) { crop[i * 3] = 255; crop[i * 3 + 1] = 0; crop[i * 3 + 2] = 0; }
}
await sharp(crop, { raw: { width: side, height: side, channels: 3 } }).png().toFile(join(newKit, "2-outlined-crop.png"));
copyFileSync(join(oldKit, "3-character-sheet.png"), join(newKit, "3-character-sheet.png"));
copyFileSync(join(oldKit, "prompt-detailed.txt"), join(newKit, "prompt.txt"));
await writeFile(join(newKit, "info.json"), JSON.stringify({ ...info, box: { ...box, ratio: "1:1" }, zonePx: n, zoneBox: { x0: zx0, y0: zy0, x1: zx1, y1: zy1 }, fits }, null, 1));
console.log(JSON.stringify({ page: info.page, oldBox: info.box, newBox: box, head: `${bw}x${bh}`, fits }));
process.exit(0);
