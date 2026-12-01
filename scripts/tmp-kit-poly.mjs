// One-off: a kit's outline = its head zone (mask-small.png) plus a hand-drawn polygon round all the old hair.
// NOZONE=1: the polygon alone (when the old zone overlaps another character).
// Usage: node scripts/tmp-kit-poly.mjs <kitDir> '<[[x,y],...] in crop px>'
import sharp from "sharp";
import { join } from "node:path";
const kit = process.argv[2], poly = JSON.parse(process.argv[3]);
const { data: o, info } = await sharp(join(kit, "1-original-crop.png")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
const z = await sharp(join(kit, "mask-small.png")).greyscale().raw().toBuffer();
const inside = (x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
const mask = Buffer.alloc(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((!process.env.NOZONE && z[y * W + x] >= 128) || inside(x + 0.5, y + 0.5)) mask[y * W + x] = 255;
await sharp(mask, { raw: { width: W, height: H, channels: 1 } }).png().toFile(join(kit, "mask.png"));
const c = Buffer.from(o), lw = Math.max(2, Math.round(W / 200));
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!mask[i]) continue; let e = false;
  for (let d = 1; d <= lw && !e; d++) for (const [a, b] of [[d, 0], [-d, 0], [0, d], [0, -d]]) { const xx = x + a, yy = y + b; if (xx < 0 || yy < 0 || xx >= W || yy >= H || !mask[yy * W + xx]) { e = true; break; } }
  if (e) { c[i * 3] = 255; c[i * 3 + 1] = 0; c[i * 3 + 2] = 0; } }
await sharp(c, { raw: { width: W, height: H, channels: 3 } }).png().toFile(join(kit, "2-outlined-crop.png"));
console.log(JSON.stringify({ maskPx: [...mask].filter((v) => v).length, of: W * H }));
