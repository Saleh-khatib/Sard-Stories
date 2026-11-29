// One-off: crop around where two masks overlap, at full resolution, overlap in yellow. usage: PAGE OUT maskA maskB
import sharp from "sharp";
const [page, out, a, b] = process.argv.slice(2) as [string, string, string, string];
const { width: W, height: H } = await sharp(page).metadata();
const [ma, mb] = await Promise.all([a, b].map((m) => sharp(m).resize(W, H).extractChannel(0).raw().toBuffer()));
let x0 = W!, y0 = H!, x1 = 0, y1 = 0;
for (let i = 0; i < W! * H!; i++) if (ma![i]! > 127 && mb![i]! > 127) { const x = i % W!, y = (i / W!) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
console.log(`overlap box x ${x0}-${x1} y ${y0}-${y1}`);
const pad = 160, L = Math.max(0, x0 - pad), T = Math.max(0, y0 - pad), w = Math.min(W! - L, x1 - x0 + 2 * pad), h = Math.min(H! - T, y1 - y0 + 2 * pad);
const img = await sharp(page).removeAlpha().extract({ left: L, top: T, width: w, height: h }).raw().toBuffer();
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const i = (y + T) * W! + x + L, o = (y * w + x) * 3, A = ma![i]! > 127, B = mb![i]! > 127;
  if (A && B) img.set([255, 230, 0], o); else if (A) img[o] = Math.min(255, img[o]! + 80); else if (B) img[o + 2] = Math.min(255, img[o + 2]! + 80);
}
await sharp(img, { raw: { width: w, height: h, channels: 3 } }).resize({ width: 700 }).jpeg({ quality: 90 }).toFile(out);
