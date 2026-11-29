// One-off: re-paste chosen face outputs through a tighter zone: the head's SAM outline grown by GROW% of its width,
// inside the original oval zone (which already keeps clear of Adam and other heads). No new model calls.
// usage: tsx scripts/tmp-jordan-tight.ts GROWPCT jobId:cand [jobId:cand...]
import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
import { findHeads } from "../src/pipeline/sidecar";
import { distanceToZero, invert } from "../src/pipeline/maskops";
import { snapBox } from "../src/pipeline/crop";
import { composite } from "../src/pipeline/composite";
const OUT = "out/jordan", PAGES = "storage/stories/world-cup-dream-68e198/pages-x4";
const page: Record<number, string> = { 41: `${PAGES}/p49ad65ca.before-jordan.png`, 43: `${PAGES}/p2b49687e.before-jordan.png`, 59: `${PAGES}/pb25ce397.before-jordan.png`, 61: `${PAGES}/p311b4b0c.before-jordan.png` };
const heads: Record<string, [number, number, number, number]> = {
  "p41-mousa": [644, 631, 1167, 1416], "p41-ali": [1761, 737, 2227, 1443], "p41-yazan": [3099, 561, 3683, 1376],
  "p43-mousa": [417, 430, 1609, 1942], "p43-yazan": [2322, 622, 3463, 2023], "p59-mousa": [2887, 159, 3300, 717],
  "p61-mousa": [2231, 2050, 2737, 2691], "p61-yazan": [2720, 1798, 3239, 2471], "p61-ali": [3335, 1841, 3856, 2574],
};
const [growS, ...picks] = process.argv.slice(2) as string[];
const s = await loadSettings(await getDb());
const iou = (a: number[], b: number[]) => { const x0 = Math.max(a[0]!, b[0]!), y0 = Math.max(a[1]!, b[1]!), x1 = Math.min(a[2]!, b[2]!), y1 = Math.min(a[3]!, b[3]!); const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0); return i / ((a[2]! - a[0]!) * (a[3]! - a[1]!) + (b[2]! - b[0]!) * (b[3]! - b[1]!) - i); };
const found: Record<number, Awaited<ReturnType<typeof findHeads>>> = {};
for (const pick of picks) {
  const [id, cand] = pick.split(":") as [string, string];
  const n = Number(id.slice(1, 3));
  const orig = await readFile(page[n]!);
  const { width: W = 0, height: H = 0 } = await sharp(orig).metadata();
  found[n] ??= await findHeads({ ...s.masking, headGrowPct: 0 }, await sharp(orig).removeAlpha().png().toBuffer());
  const r = heads[id]!;
  const h = found[n]!.heads.map((x) => ({ x, v: iou(x.box, r) })).sort((a, b) => b.v - a.v)[0]!;
  if (h.v < 0.6) throw new Error(`${id}: no SAM head matches (best IoU ${h.v.toFixed(2)})`);
  if (h.x.mask.length !== W * H) throw new Error(`${id}: SAM mask is ${h.x.mask.length}, page ${W * H}`);
  const tight = Uint8Array.from(h.x.mask, (v) => (v ? 1 : 0));
  const d = distanceToZero(invert(tight), W, H);
  const grow = ((r[2] - r[0]) * Number(growS)) / 100;
  const oval = await sharp(await readFile(`${OUT}/${id}-mask.png`)).extractChannel(0).raw().toBuffer();
  const m = Buffer.alloc(W * H);
  let n1 = 0, n0 = 0;
  for (let i = 0; i < W * H; i++) { if (oval[i]! > 127) n0++; if (oval[i]! > 127 && d[i]! <= grow) { m[i] = 255; n1++; } }
  const mask = await sharp(m, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
  await writeFile(`${OUT}/${id}-tmask.png`, mask);
  const box = snapBox({ left: r[0], top: r[1], width: r[2] - r[0], height: r[3] - r[1] }, W, H, 120);
  const raw = await readFile(`${OUT}/${id}-${cand}-raw.png`);
  const c = await composite(orig, raw, mask, box, s, { matchSkin: false });
  if (!c.ok) throw new Error(`${id}: ${c.reason}`);
  await writeFile(`${OUT}/${id}-${cand}-tight-page.png`, c.image);
  const pad = Math.round((r[2] - r[0]) * 0.6);
  const ex = { left: Math.max(0, r[0] - pad), top: Math.max(0, r[1] - pad), width: 0, height: 0 };
  ex.width = Math.min(W, r[2] + pad) - ex.left; ex.height = Math.min(H, r[3] + pad) - ex.top;
  await sharp(c.image).extract(ex).resize(900, 900, { fit: "inside" }).jpeg({ quality: 90 }).toFile(`${OUT}/${id}-${cand}-tight.jpg`);
  console.log(id, cand, `zone ${n0} -> ${n1} px (${Math.round((n1 / n0) * 100)}%)`);
}
process.exit(0);
