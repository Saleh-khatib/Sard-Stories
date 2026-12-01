// One-off, no AI: turn the green LED "1" on Shahm's p61 substitution board into a "7".
// The 1 is three LED bars: a slanted flag, a stem and a base. A 7 is a top bar plus the stem, so:
// erase the flag and the base (filled from the dark board around them), keep the stem down to its bottom, and copy
// the base bar (same LEDs) to the top as the 7's bar, its right end on the stem. Edits stay inside the board zone
// (inst-b5c704d2-v1); every pixel outside it is checked byte-identical.
// usage: tmp-board-seven.mts ORDER_ID [--place]
import sharp from "sharp";
import { execSync } from "node:child_process";
import { copyFile } from "node:fs/promises";

const [order] = process.argv.slice(2) as [string];
const place = process.argv.includes("--place");
const sid = "world-cup-dream-barcelona-bb098a-v2-p61";
const DB = "storage/app.sqlite";
const q = (s: string) => execSync(`sqlite3 ${DB} "${s}"`).toString().trim();
const src = q(`select path from scene_results where order_id='${order}' and scene_id='${sid}' and status='done' order by id desc limit 1`);
const maskPath = q(`select mask_path from instances where id='inst-b5c704d2-v1'`);
const { data: page, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
const zm = await sharp(maskPath).extractChannel(0).raw().toBuffer();

// Work in a crop (measured: flag rows 164-204, stem cols 308-348 to row 390, base rows 384-426, in crop pixels).
const C = { left: 300, top: 0, width: 600, height: 560 };
const w = C.width, h = C.height, n = w * h;
const img = new Float32Array(n * 3), zone = new Uint8Array(n);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const P = ((y + C.top) * W + x + C.left), i = y * w + x;
  for (let c = 0; c < 3; c++) img[i * 3 + c] = page[P * 3 + c]!;
  zone[i] = zm[P]! > 127 ? 1 : 0;
}
const green = (i: number) => { const r = img[i * 3]!, g = img[i * 3 + 1]!, b = img[i * 3 + 2]!; return Math.max(0, Math.min(1, (g - Math.max(r, b) - 15) / 70)); };
const STEM = { x0: 306, x1: 352, y1: 390 };
const inStem = (x: number, y: number) => x >= STEM.x0 && x <= STEM.x1 && y >= 160 && y <= STEM.y1;

// 1. Hole: every lit pixel (and its glow) of the flag and the base; the stem stays.
const lit = new Uint8Array(n);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (green(i) > 0.02 && ((y >= 150 && y <= 212) || (y >= 376 && y <= 440)) && !inStem(x, y)) lit[i] = 1; }
const hole = dilate(lit, 4);
for (let i = 0; i < n; i++) if (!zone[i]) hole[i] = 0;
const clean = fill(img, hole);

// 2. The base bar, copied up as the 7's top bar: its right end (x 420) onto the stem's right edge, its top onto the flag's top.
const dx = STEM.x1 - 420, dy = 164 - 384;
const out = Float32Array.from(clean);
for (let y = 376; y <= 440; y++) for (let x = 200; x <= 430; x++) {
  const s = y * w + x;
  // the base bar alone: not the stem's bottom
  if (x >= STEM.x0 && x <= STEM.x1 && y <= STEM.y1) continue;
  const a = green(s); if (a <= 0) continue;
  const tx = x + dx, ty = y + dy, t = ty * w + tx;
  if (tx < 0 || ty < 0 || !zone[t] || inStem(tx, ty)) continue;
  for (let c = 0; c < 3; c++) out[t * 3 + c] = clean[t * 3 + c]! * (1 - a) + img[s * 3 + c]! * a;
}

// 3. Write back zone pixels; check nothing outside the zone moved.
const res = Buffer.from(page);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const i = y * w + x; if (!zone[i]) continue;
  const P = ((y + C.top) * W + x + C.left) * 3;
  for (let c = 0; c < 3; c++) res[P + c] = Math.round(Math.max(0, Math.min(255, out[i * 3 + c]!)));
}
let bad = 0; for (let p = 0; p < W * H; p++) if (zm[p]! <= 127) for (let c = 0; c < 3; c++) if (res[p * 3 + c] !== page[p * 3 + c]) bad++;
if (bad) throw new Error(`${bad} values changed outside the board zone`);
const file = "out/order-test/shirt-number/swap/p61-board.png";
await sharp(res, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(file);
await sharp(res, { raw: { width: W, height: H, channels: 3 } }).extract(C).png().toFile("out/order-test/shirt-number/swap/p61-board-crop.png");
console.log(`outside-identical, ${file} (from ${src})`);
if (place) {
  const dest = `storage/orders/${order}/scenes/${sid}-n7-boardswap.png`;
  await copyFile(file, dest);
  execSync(`sqlite3 ${DB} "insert into scene_results (order_id, scene_id, status, path, flagged_instances, cost_usd, outside_union_identical, created_at) values ('${order}','${sid}','done','${dest}','[]',0,1,'${new Date().toISOString()}')"`);
  console.log(`placed ${dest}`);
}
process.exit(0);

function dilate(m: Uint8Array, r: number) {
  let a = m;
  for (let k = 0; k < r; k++) {
    const b = new Uint8Array(a);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (a[i]) continue; if ((x > 0 && a[i - 1]) || (x < w - 1 && a[i + 1]) || (y > 0 && a[i - w]) || (y < h - 1 && a[i + w])) b[i] = 1; }
    a = b;
  }
  return a;
}
function boxBlur(s: Float32Array, ch: number, r: number) {
  const tmp = new Float32Array(s.length), o = new Float32Array(s.length);
  for (let y = 0; y < h; y++) for (let c = 0; c < ch; c++) { let a = 0; const row = y * w; for (let x = -r; x <= r; x++) a += s[(row + Math.min(w - 1, Math.max(0, x))) * ch + c]!; for (let x = 0; x < w; x++) { tmp[(row + x) * ch + c] = a / (2 * r + 1); a += s[(row + Math.min(w - 1, x + r + 1)) * ch + c]! - s[(row + Math.max(0, x - r)) * ch + c]!; } }
  for (let x = 0; x < w; x++) for (let c = 0; c < ch; c++) { let a = 0; for (let y = -r; y <= r; y++) a += tmp[(Math.min(h - 1, Math.max(0, y)) * w + x) * ch + c]!; for (let y = 0; y < h; y++) { o[(y * w + x) * ch + c] = a / (2 * r + 1); a += tmp[(Math.min(h - 1, y + r + 1) * w + x) * ch + c]! - tmp[(Math.max(0, y - r) * w + x) * ch + c]!; } }
  return o;
}
function fill(im: Float32Array, hl: Uint8Array) {
  const o = Float32Array.from(im), done = Uint8Array.from(hl, (v) => (v ? 0 : 1));
  // Known = not in the hole and not lit (the stem's glow must not bleed into the filled board).
  const known = new Float32Array(n), val = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) if (!hl[i] && green(i) < 0.02) { known[i] = 1; for (let c = 0; c < 3; c++) val[i * 3 + c] = im[i * 3 + c]!; }
  for (const r of [3, 6, 12, 24, 48, 96]) {
    const b3 = (s: Float32Array, ch: number) => boxBlur(boxBlur(boxBlur(s, ch, r), ch, r), ch, r);
    const kb = b3(known, 1), vb = b3(val, 3);
    for (let i = 0; i < n; i++) if (!done[i] && kb[i]! > 0.25) { for (let c = 0; c < 3; c++) o[i * 3 + c] = vb[i * 3 + c]! / kb[i]!; done[i] = 1; }
  }
  return o;
}
