// One-off "Photoshop" fix: replace the made-up maker logo on the white Jordan shirts with the real KELME logo.
// For each rough box: the old logo's ink (dark, near-neutral pixels on the white shirt) is found near the box, erased
// by filling it from the fabric around it (harmonic fill, so the shirt's shading carries on), and the KELME logo is laid
// on top as ink multiplied into the fabric (folds and light stay), scaled DOWN to the old logo's size, turned to its
// angle, and softened to the art's softness. Only the old ink and the new logo's footprint change (feathered); pixels
// outside that mask are checked byte-for-byte. Writes <out>.png, <out>-mask.png and <out>-zoom.png (before/after).
// usage: tmp-kelme-logo.ts PAGE_PNG LOGO_PNG OUT_PREFIX "x,y,w,h[,rotDeg[,scale[,dx,dy]]];..."
//   box: rough box around the old logo (mark + word). rotDeg: logo angle (clockwise). scale: logo size vs the old
//   logo's ink height (default 1). dx,dy: nudge in page pixels.
import sharp from "sharp";

const [pagePng, logoPng, out, specArg] = process.argv.slice(2) as [string, string, string, string];
const specs = specArg.split(";").filter(Boolean).map((s) => s.split(",").map(Number));
const { data: page, info } = await sharp(pagePng).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height;
const res = Buffer.from(page);
const mask = new Float32Array(W * H);
const logoMeta = await sharp(logoPng).metadata();
const LW = logoMeta.width!, LH = logoMeta.height!;
// the logo's alpha, tightly cropped to its ink
const la = await sharp(logoPng).ensureAlpha().extractChannel(3).raw().toBuffer();
const zooms: Buffer[] = [];
const report: unknown[] = [];

const lumOf = (p: number) => 0.299 * page[p]! + 0.587 * page[p + 1]! + 0.114 * page[p + 2]!;
const satOf = (p: number) => Math.max(page[p]!, page[p + 1]!, page[p + 2]!) - Math.min(page[p]!, page[p + 1]!, page[p + 2]!);

for (const [bx0, by0, bw0, bh0, rot = 0, scale = 1, dx = 0, dy = 0] of specs as number[][] as [number, number, number, number, number?, number?, number?, number?][]) {
  // search window around the rough box
  const gx = Math.round(bw0 * 0.6), gy = Math.round(bh0 * 0.6);
  const S = { x: Math.max(0, bx0 - gx), y: Math.max(0, by0 - gy), x1: Math.min(W, bx0 + bw0 + gx), y1: Math.min(H, by0 + bh0 + gy) };
  // fabric: the bright, near-neutral pixels of the window
  const fab: number[] = [];
  for (let y = S.y; y < S.y1; y++) for (let x = S.x; x < S.x1; x++) { const p = (y * W + x) * 3; if (satOf(p) < 60) fab.push(lumOf(p)); }
  fab.sort((a, b) => a - b);
  const fabLum = fab[Math.floor(fab.length * 0.75)] ?? 200;
  // old ink: clearly darker than the fabric and not strongly coloured (hair, skin and the red trim are coloured)
  const sw = S.x1 - S.x, sh = S.y1 - S.y;
  const ink = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const p = ((S.y + y) * W + S.x + x) * 3;
    // (warm darks are hair or skin shadow, not printed ink: the ink is black or navy)
    // INKWARM=<n>: where the logo touches hair, only ink that is not warm (red minus blue below n) counts
    if (lumOf(p) < fabLum - 55 && satOf(p) < Number(process.env.INKSAT ?? 70) && (!process.env.INKWARM || page[p]! - page[p + 2]! < Number(process.env.INKWARM))) ink[y * sw + x] = 1;
  }
  // keep only ink components that touch the rough box
  const comp = new Int32Array(sw * sh).fill(-1);
  const keep = new Set<number>();
  let nc = 0;
  for (let i = 0; i < sw * sh; i++) {
    if (!ink[i] || comp[i]! >= 0) continue;
    const st = [i]; comp[i] = nc; let touches = false; const members: number[] = [];
    while (st.length) {
      const j = st.pop()!; members.push(j);
      const x = j % sw, y = (j / sw) | 0;
      if (S.x + x >= bx0 && S.x + x < bx0 + bw0 && S.y + y >= by0 && S.y + y < by0 + bh0) touches = true;
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const) {
        const X = x + ox, Y = y + oy; if (X < 0 || Y < 0 || X >= sw || Y >= sh) continue;
        const k = Y * sw + X; if (ink[k] && comp[k]! < 0) { comp[k] = nc; st.push(k); }
      }
    }
    // components that run far outside the box (a dark sleeve edge, a shadow) are not the logo
    let mx0 = 1e9, my0 = 1e9, mx1 = -1, my1 = -1;
    for (const j of members) { const x = j % sw, y = (j / sw) | 0; mx0 = Math.min(mx0, x); my0 = Math.min(my0, y); mx1 = Math.max(mx1, x); my1 = Math.max(my1, y); }
    const inside = mx0 >= bx0 - S.x - bw0 * 0.35 && mx1 <= bx0 - S.x + bw0 * 1.35 && my0 >= by0 - S.y - bh0 * 0.35 && my1 <= by0 - S.y + bh0 * 1.35;
    if (touches && (inside || process.env.CLIP)) keep.add(nc);
    nc++;
  }
  let ix0 = 1e9, iy0 = 1e9, ix1 = -1, iy1 = -1, inkN = 0;
  const inkR: number[] = [], inkG: number[] = [], inkB: number[] = [];
  // CLIP=1: a component that runs on outside the box (the logo touching hair) is cut at the box, grown a little
  const mgx = bw0 * 0.06, mgy = bh0 * 0.06;
  const inBox = (i: number) => { const X = S.x + (i % sw), Y = S.y + ((i / sw) | 0); return X >= bx0 - mgx && X < bx0 + bw0 + mgx && Y >= by0 - mgy && Y < by0 + bh0 + mgy; };
  for (let i = 0; i < sw * sh; i++) if (ink[i] && keep.has(comp[i]!) && (!process.env.CLIP || inBox(i))) {
    const x = i % sw, y = (i / sw) | 0; inkN++;
    ix0 = Math.min(ix0, x); iy0 = Math.min(iy0, y); ix1 = Math.max(ix1, x); iy1 = Math.max(iy1, y);
    const p = ((S.y + y) * W + S.x + x) * 3; inkR.push(page[p]!); inkG.push(page[p + 1]!); inkB.push(page[p + 2]!);
  } else ink[i] = 0;
  if (inkN < 20) { report.push({ box: [bx0, by0, bw0, bh0], skipped: "no logo ink found" }); continue; }
  // the old logo's ink box, in page pixels; the new logo is centred on it and as tall as it
  const B = { x: S.x + ix0, y: S.y + iy0, w: ix1 - ix0 + 1, h: iy1 - iy0 + 1 };
  const med = (v: number[]) => { const s2 = [...v].sort((a, b) => a - b); return s2[Math.floor(s2.length * 0.2)]!; };
  const inkCol = [med(inkR), med(inkG), med(inkB)];

  // erase: grow the ink by a little (its soft edge), fill it from the fabric around it
  const grow = Math.max(2, Math.round(B.h / 30));
  const er = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (ink[y * sw + x])
    for (let oy = -grow; oy <= grow; oy++) for (let ox = -grow; ox <= grow; ox++) { const X = x + ox, Y = y + oy; if (X >= 0 && Y >= 0 && X < sw && Y < sh && ox * ox + oy * oy <= grow * grow) er[Y * sw + X] = 1; }
  const F = new Float32Array(sw * sh * 3);
  for (let i = 0; i < sw * sh; i++) { const p = ((S.y + ((i / sw) | 0)) * W + S.x + (i % sw)) * 3; for (let k = 0; k < 3; k++) F[i * 3 + k] = page[p + k]!; }
  // start from the fabric colour so the fill converges quickly, then relax (Jacobi) with the known ring fixed
  const fabCol = [0, 1, 2].map((k) => { const v: number[] = []; for (let i = 0; i < sw * sh; i++) if (!er[i] && satOf(((S.y + ((i / sw) | 0)) * W + S.x + (i % sw)) * 3) < 60) v.push(F[i * 3 + k]!); v.sort((a, b) => a - b); return v[Math.floor(v.length * 0.6)] ?? 230; });
  for (let i = 0; i < sw * sh; i++) if (er[i]) for (let k = 0; k < 3; k++) F[i * 3 + k] = fabCol[k]!;
  const fabLike = new Uint8Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) { const p = ((S.y + ((i / sw) | 0)) * W + S.x + (i % sw)) * 3; fabLike[i] = lumOf(p) > fabLum - 95 && satOf(p) < 75 ? 1 : 0; }
  const iters = Math.max(200, Math.round(B.h * 6));
  for (let it = 0; it < iters; it++) for (let y = 1; y < sh - 1; y++) for (let x = 1; x < sw - 1; x++) {
    const i = y * sw + x; if (!er[i]) continue;
    // average only over erased or shirt-like neighbours, so hair or a ribbon next to the old ink does not bleed in
    let n = 0; const acc: [number, number, number] = [0, 0, 0];
    for (const j of [i - 1, i + 1, i - sw, i + sw]) { if (!er[j] && !fabLike[j]) continue; n++; for (let k = 0; k < 3; k++) acc[k] = acc[k]! + F[j * 3 + k]!; }
    if (n) for (let k = 0; k < 3; k++) F[i * 3 + k] = acc[k]! / n;
  }

  // the new logo: scaled down to the old ink's height (never enlarged), turned, softened
  const target = B.h * scale;
  let k2 = target / LH;
  if (LW * k2 > B.w * 1.25) k2 = (B.w * 1.25) / LW; // a narrow old logo: keep the new one within its width
  const lw = Math.max(2, Math.round(LW * k2)), lh = Math.max(2, Math.round(LH * k2));
  if (lw > LW || lh > LH) throw new Error("logo would need enlarging");
  const soft = Math.max(0.45, lh / 110);
  const pad = Math.ceil(Math.max(lw, lh) * 0.3);
  const small = await sharp(la, { raw: { width: LW, height: LH, channels: 1 } }).resize(lw, lh, { kernel: "lanczos3" })
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: "#000000" }).rotate(rot, { background: "#000000" }).blur(soft).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  const aw = small.info.width, ah = small.info.height, A = small.data;
  const cx = B.x + B.w / 2 + dx, cy = B.y + B.h / 2 + dy;
  const ax0 = Math.round(cx - aw / 2), ay0 = Math.round(cy - ah / 2);

  // composite inside the window: erased fabric, then logo ink multiplied into it
  const brightFab = Math.max(1, (fabCol[0]! + fabCol[1]! + fabCol[2]!) / 3);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const X = S.x + x, Y = S.y + y, p = (Y * W + X) * 3, i = y * sw + x;
    const qx = X - ax0, qy = Y - ay0;
    let a = qx >= 0 && qy >= 0 && qx < aw && qy < ah ? A[qy * aw + qx]! / 255 : 0;
    if (!er[i] && a < 0.004) continue;
    const base = [0, 1, 2].map((k) => (er[i] ? F[i * 3 + k]! : page[p + k]!));
    // the logo is printed on the shirt: where something lies in front of it (hair, a ribbon, a hand) it stays hidden
    const bl = 0.299 * base[0]! + 0.587 * base[1]! + 0.114 * base[2]!, bs = Math.max(...base) - Math.min(...base);
    const fabW = Math.min(1, Math.max(0, (bl - (fabLum - 95)) / 30)) * Math.min(1, Math.max(0, (75 - bs) / 25));
    a *= fabW;
    const shade = (base[0]! + base[1]! + base[2]!) / 3 / brightFab;
    for (let k = 0; k < 3; k++) {
      const v = base[k]! * (1 - a) + a * inkCol[k]! * Math.min(1.15, shade);
      res[p + k] = Math.max(0, Math.min(255, Math.round(v)));
    }
    mask[Y * W + X] = 1;
  }
  report.push({ box: [bx0, by0, bw0, bh0], ink: [B.x, B.y, B.w, B.h], logo: [lw, lh], rot, inkCol: inkCol.map(Math.round), fabLum: Math.round(fabLum) });
  const z = { left: Math.max(0, B.x - B.w), top: Math.max(0, B.y - B.h), width: 0, height: 0 };
  z.width = Math.min(W - z.left, B.w * 3); z.height = Math.min(H - z.top, B.h * 3);
  const sz = 300;
  const before = await sharp(page, { raw: { width: W, height: H, channels: 3 } }).extract(z).resize(sz, sz, { fit: "contain", background: "#fff" }).png().toBuffer();
  const after = await sharp(res, { raw: { width: W, height: H, channels: 3 } }).extract(z).resize(sz, sz, { fit: "contain", background: "#fff" }).png().toBuffer();
  zooms.push(await sharp({ create: { width: sz * 2 + 10, height: sz, channels: 3, background: "#fff" } }).composite([{ input: before, left: 0, top: 0 }, { input: after, left: sz + 10, top: 0 }]).png().toBuffer());
}
let diff = 0;
for (let i = 0; i < W * H; i++) if (!mask[i]) for (let k = 0; k < 3; k++) if (page[i * 3 + k] !== res[i * 3 + k]) diff++;
if (diff) throw new Error(`pixels changed outside the mask: ${diff}`);
await sharp(res, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(`${out}.png`);
const m8 = Buffer.alloc(W * H); for (let i = 0; i < W * H; i++) m8[i] = mask[i] ? 255 : 0;
await sharp(m8, { raw: { width: W, height: H, channels: 1 } }).png().toFile(`${out}-mask.png`);
if (zooms.length) {
  const cols = 3, rows = Math.ceil(zooms.length / cols);
  await sharp({ create: { width: cols * 620, height: rows * 310, channels: 3, background: "#bbb" } })
    .composite(zooms.map((b, i) => ({ input: b, left: (i % cols) * 620, top: Math.floor(i / cols) * 310 }))).png().toFile(`${out}-zoom.png`);
}
console.log(JSON.stringify({ out, logos: report }));
process.exit(0);
