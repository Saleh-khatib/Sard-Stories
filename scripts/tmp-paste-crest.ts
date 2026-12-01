// One-off "Photoshop" fix: paste the real Jordan crest over the made-up badges on a page. For each box: the old badge
// (box grown by GROW) is cleared to the shirt underneath (fabric colour and broad shading interpolated from a ring
// around it), the crest is scaled DOWN into the box (never enlarged past its source), lit by that same fabric shading,
// softened to the art's softness, and composited with a feathered edge. Only pixels inside the grown boxes change
// (checked byte-for-byte). Writes <out>.png (page), <out>-mask.png and <out>-zoom.png (before/after of each badge).
// usage: tmp-paste-crest.ts PAGE_PNG CREST_PNG OUT_PREFIX "x,y,w,h;x,y,w,h;..." [GROW=0.18] [SCALE=1.06]
import sharp from "sharp";

const [pagePng, crestPng, out, boxesArg, growArg, scaleArg] = process.argv.slice(2) as [string, string, string, string, string?, string?];
const GROW = Number(growArg ?? 0.18), SCALE = Number(scaleArg ?? 1.06);
const boxes = boxesArg.split(";").filter(Boolean).map((b) => b.split(",").map(Number) as [number, number, number, number]);
const { data: page, info } = await sharp(pagePng).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
const res = Buffer.from(page);
const mask = Buffer.alloc(W * H);
const crestMeta = await sharp(crestPng).metadata();
const zooms: Buffer[] = [];

for (const [bx, by, bw, bh] of boxes) {
  // region to clean: the box grown on every side; ring: a band around it that is plain shirt
  const gx = Math.round(bw * GROW), gy = Math.round(bh * GROW);
  const R = { x: Math.max(0, bx - gx), y: Math.max(0, by - gy), w: 0, h: 0 };
  R.w = Math.min(W, bx + bw + gx) - R.x; R.h = Math.min(H, by + bh + gy) - R.y;
  const pad = Math.round(Math.max(R.w, R.h) * 0.6);
  const O = { x: Math.max(0, R.x - pad), y: Math.max(0, R.y - pad), w: 0, h: 0 };
  O.w = Math.min(W, R.x + R.w + pad) - O.x; O.h = Math.min(H, R.y + R.h + pad) - O.y;
  const ow = O.w, oh = O.h, on = ow * oh;
  const inR = (x: number, y: number) => x >= R.x - O.x && x < R.x - O.x + R.w && y >= R.y - O.y && y < R.y - O.y + R.h;
  // ring weight: pixels outside R close to the ring's typical (median) colour, i.e. the shirt itself, so arms, hair
  // and numbers do not leak into the fill
  const cand: number[] = [];
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) if (!inR(x, y)) cand.push(((O.y + y) * W + O.x + x) * 3);
  const med = [0, 1, 2].map((k3) => { const v = cand.map((p) => page[p + k3]!).sort((u, w2) => u - w2); return v[Math.floor(v.length / 2)]!; });
  const wgt = Buffer.alloc(on), prod = Buffer.alloc(on * 3);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const i = y * ow + x, p = ((O.y + y) * W + O.x + x) * 3;
    const r = page[p]!, g = page[p + 1]!, b = page[p + 2]!;
    const shirt = !inR(x, y) && Math.abs(r - med[0]!) + Math.abs(g - med[1]!) + Math.abs(b - med[2]!) < 70;
    if (shirt) { wgt[i] = 255; prod[i * 3] = r; prod[i * 3 + 1] = g; prod[i * 3 + 2] = b; }
  }
  const sig = Math.max(3, Math.max(R.w, R.h) / 3);
  const a = await sharp(prod, { raw: { width: ow, height: oh, channels: 3 } }).blur(sig).raw().toBuffer();
  const c = await sharp(wgt, { raw: { width: ow, height: oh, channels: 1 } }).blur(sig).extractChannel(0).raw().toBuffer();
  // the shirt's own white (for lighting the crest): the brightest typical ring colour
  const ring: number[][] = [];
  for (let i = 0; i < on; i++) if (wgt[i]) ring.push([prod[i * 3]!, prod[i * 3 + 1]!, prod[i * 3 + 2]!]);
  if (ring.length < 50) throw new Error(`box ${bx},${by}: no plain shirt around the badge`);
  ring.sort((u, v) => (v[0]! + v[1]! + v[2]!) - (u[0]! + u[1]! + u[2]!));
  const white = ring[Math.floor(ring.length * 0.1)]!;
  // crest scaled into the box (keeping its aspect), centred, a little larger to cover the old badge
  const k = Math.min(bw / crestMeta.width!, bh / crestMeta.height!) * SCALE;
  const cw = Math.max(2, Math.round(crestMeta.width! * k)), chh = Math.max(2, Math.round(crestMeta.height! * k));
  if (cw > crestMeta.width! || chh > crestMeta.height!) throw new Error("crest would need enlarging");
  const soft = Math.max(0.3, chh / 160);
  const crest = await sharp(crestPng).resize(cw, chh, { kernel: "lanczos3" }).blur(soft).ensureAlpha().raw().toBuffer();
  const cx = Math.round(bx + bw / 2 - cw / 2), cy = Math.round(by + bh / 2 - chh / 2);
  // feathered mask over R
  const fm = Buffer.alloc(R.w * R.h);
  const f = Math.max(2, Math.round(Math.min(gx, gy) * 0.7));
  for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) {
    const d = Math.min(x, y, R.w - 1 - x, R.h - 1 - y);
    fm[y * R.w + x] = Math.round(255 * Math.min(1, (d + 1) / f));
  }
  for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) {
    const X = R.x + x, Y = R.y + y, p = (Y * W + X) * 3, i = (Y - O.y) * ow + (X - O.x);
    const fill = [0, 1, 2].map((k3) => (c[i]! > 2 ? (a[i * 3 + k3]! * 255) / c[i]! : page[p + k3]!));
    let col = fill;
    const qx = X - cx, qy = Y - cy;
    if (qx >= 0 && qy >= 0 && qx < cw && qy < chh) {
      const q = (qy * cw + qx) * 4, al = crest[q + 3]! / 255;
      const lum = (fill[0]! + fill[1]! + fill[2]!) / Math.max(1, white[0]! + white[1]! + white[2]!);
      col = [0, 1, 2].map((k3) => fill[k3]! * (1 - al) + al * crest[q + k3]! * Math.min(1.1, lum));
    }
    const m = fm[y * R.w + x]! / 255;
    for (let k3 = 0; k3 < 3; k3++) res[p + k3] = Math.max(0, Math.min(255, Math.round(page[p + k3]! * (1 - m) + col[k3]! * m)));
    if (m > 0) mask[Y * W + X] = Math.max(mask[Y * W + X]!, fm[y * R.w + x]!);
  }
  const z = { left: Math.max(0, R.x - gx), top: Math.max(0, R.y - gy), width: 0, height: 0 };
  z.width = Math.min(W - z.left, R.w + 2 * gx); z.height = Math.min(H - z.top, R.h + 2 * gy);
  const before = await sharp(page, { raw: { width: W, height: H, channels: 3 } }).extract(z).resize(260, 260, { fit: "contain", background: "#fff" }).png().toBuffer();
  const after = await sharp(res, { raw: { width: W, height: H, channels: 3 } }).extract(z).resize(260, 260, { fit: "contain", background: "#fff" }).png().toBuffer();
  zooms.push(await sharp({ create: { width: 530, height: 260, channels: 3, background: "#fff" } }).composite([{ input: before, left: 0, top: 0 }, { input: after, left: 270, top: 0 }]).png().toBuffer());
}
let diff = 0;
for (let i = 0; i < W * H; i++) if (!mask[i]) for (let k3 = 0; k3 < 3; k3++) if (page[i * 3 + k3] !== res[i * 3 + k3]) diff++;
if (diff) throw new Error(`pixels changed outside the mask: ${diff}`);
await sharp(res, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(`${out}.png`);
await sharp(mask, { raw: { width: W, height: H, channels: 1 } }).png().toFile(`${out}-mask.png`);
const cols = 3, rows = Math.ceil(zooms.length / cols);
await sharp({ create: { width: cols * 540, height: rows * 270, channels: 3, background: "#ddd" } })
  .composite(zooms.map((b, i) => ({ input: b, left: (i % cols) * 540, top: Math.floor(i / cols) * 270 }))).png().toFile(`${out}-zoom.png`);
console.log(JSON.stringify({ out, badges: boxes.length, maskPx: mask.reduce((s2, v) => s2 + (v ? 1 : 0), 0) }));
process.exit(0);
