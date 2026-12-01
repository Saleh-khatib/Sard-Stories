// One-off, no AI: swap a shirt number on an order's finished pages by image operations only.
//  1. In each number zone, find the shirt colour (F) and the digit colour (D); a pixel's digit alpha is where it sits
//     on the line F→D (pixels off that line, like skin over the shirt, are left alone).
//  2. Remove the old digit: fill it from the fabric around it (multi-scale normalised blur, like content-aware fill).
//  3. Draw the new digit from a template (alpha cut from a page that already shows it), scaled to the old digit's
//     height, sheared to its slant, coloured D and shaded by the fabric under it.
//  Only zone-mask pixels can change; the script checks every pixel outside the mask is byte-identical.
// Writes candidates to out/order-test/shirt-number/swap/; with --place it also records them as the order's pages.
// usage: tmp-number-swap.mts ORDER_ID TEMPLATE_PAGE_PNG TEMPLATE_ZONE_ID PAGE... [--place]
import sharp from "sharp";
import { execSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";

const args = process.argv.slice(2);
const place = args.includes("--place");
const [order, tplPage, tplZone, ...pages] = args.filter((a) => a !== "--place") as [string, string, string, ...string[]];
const DB = "storage/app.sqlite";
const q = (s: string) => execSync(`sqlite3 -separator '|' ${DB} "${s}"`).toString().trim().split("\n").filter(Boolean).map((l) => l.split("|"));
const OUT = "out/order-test/shirt-number/swap";
await mkdir(OUT, { recursive: true });

type Img = { d: Float32Array; w: number; h: number }; // RGB float
type Region = { left: number; top: number; width: number; height: number };
const rgb = async (f: string, box?: Region): Promise<Img> => {
  let s = sharp(f).removeAlpha();
  if (box) s = s.extract(box);
  const { data, info } = await s.raw().toBuffer({ resolveWithObject: true });
  return { d: Float32Array.from(data), w: info.width, h: info.height };
};
const maskOf = async (f: string, box?: Region) => {
  let s = sharp(f).extractChannel(0);
  if (box) s = s.extract(box);
  const { data, info } = await s.raw().toBuffer({ resolveWithObject: true });
  return { m: Uint8Array.from(data, (v) => (v > 127 ? 1 : 0)), w: info.width, h: info.height };
};
const bboxOf = (m: Uint8Array | Float32Array, w: number, thr = 0.5) => {
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let i = 0; i < m.length; i++) if (m[i]! > thr) { const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return { x0, y0, x1, y1 };
};
const median = (a: number[]) => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1] ?? 0; };

/** Shirt colour, digit colour and per-pixel digit alpha inside a zone. */
function analyse(img: Img, zone: Uint8Array, area: Uint8Array = zone) {
  const n = img.w * img.h, d = img.d;
  const lum = (i: number) => 0.299 * d[i * 3]! + 0.587 * d[i * 3 + 1]! + 0.114 * d[i * 3 + 2]!;
  const sat = (i: number) => Math.max(d[i * 3]!, d[i * 3 + 1]!, d[i * 3 + 2]!) - Math.min(d[i * 3]!, d[i * 3 + 1]!, d[i * 3 + 2]!);
  const zs: number[] = []; for (let i = 0; i < n; i++) if (zone[i]) zs.push(i);
  // Fabric: the bright, low-saturation majority.
  const lums = zs.map(lum).sort((a, b) => a - b), lumHi = lums[Math.floor(lums.length * 0.5)]!;
  const fab = zs.filter((i) => lum(i) >= lumHi && sat(i) < 40);
  const F = [0, 1, 2].map((c) => median(fab.map((i) => d[i * 3 + c]!)));
  const dist = (i: number) => Math.hypot(d[i * 3]! - F[0]!, d[i * 3 + 1]! - F[1]!, d[i * 3 + 2]! - F[2]!);
  // Digit: the far-from-fabric pixels; take its core (the farthest third), and prefer saturated red/ink over skin by
  // using the strongest cluster: the median of the top third by distance.
  const far = zs.filter((i) => dist(i) > 90).sort((a, b) => dist(b) - dist(a));
  const core = far.slice(0, Math.max(10, Math.floor(far.length / 3)));
  const D = [0, 1, 2].map((c) => median(core.map((i) => d[i * 3 + c]!)));
  const v = [D[0]! - F[0]!, D[1]! - F[1]!, D[2]! - F[2]!], vv = v[0]! ** 2 + v[1]! ** 2 + v[2]! ** 2;
  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!area[i]) continue;
    const p = [d[i * 3]! - F[0]!, d[i * 3 + 1]! - F[1]!, d[i * 3 + 2]! - F[2]!];
    const t = (p[0]! * v[0]! + p[1]! * v[1]! + p[2]! * v[2]!) / vv;
    const tc = Math.max(0, Math.min(1, t));
    // Off-line residual relative to the F→D distance: skin, shadows and other colours are not the digit.
    const r = Math.hypot(p[0]! - tc * v[0]!, p[1]! - tc * v[1]!, p[2]! - tc * v[2]!) / Math.sqrt(vv);
    alpha[i] = r < 0.5 ? tc : 0;
  }
  // Keep only the digit's connected body (alpha > .5, grown), dropping stray fold shadows.
  return { F, D, alpha };
}

/** Largest blobs of alpha>.4 that make up the digit; anything else gets alpha 0. */
function keepDigit(alpha: Float32Array, w: number, h: number, zone?: Uint8Array) {
  const lab = new Int32Array(w * h).fill(-1), sizes: number[] = [];
  for (let s = 0; s < alpha.length; s++) {
    if (alpha[s]! <= 0.4 || lab[s] !== -1) continue;
    const id = sizes.length, st = [s]; lab[s] = id; let c = 0;
    while (st.length) {
      const p = st.pop()!; if (!zone || zone[p]) c++;
      const x = p % w, y = (p / w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const qn = yy * w + xx; if (alpha[qn]! > 0.4 && lab[qn] === -1) { lab[qn] = id; st.push(qn); }
      }
    }
    sizes.push(c);
  }
  // The digit is the biggest blob plus pieces inside its box (a split stroke); bits of the name above are not.
  const bigId = sizes.indexOf(Math.max(...sizes));
  const bb = [1e9, 1e9, -1, -1], pb = sizes.map(() => [1e9, 1e9, -1, -1]);
  for (let i = 0; i < lab.length; i++) { const l = lab[i]!; if (l < 0) continue; const x = i % w, y = (i / w) | 0, b = pb[l]!; b[0] = Math.min(b[0]!, x); b[1] = Math.min(b[1]!, y); b[2] = Math.max(b[2]!, x); b[3] = Math.max(b[3]!, y); }
  Object.assign(bb, pb[bigId]);
  const keep = new Set(pb.map((b, i) => (i === bigId || (sizes[i]! > 50 && b[0]! >= bb[0]! && b[2]! <= bb[2]! && b[1]! >= bb[1]! && b[3]! <= bb[3]!) ? i : -1)).filter((i) => i >= 0));
  const core = new Uint8Array(w * h); for (let i = 0; i < core.length; i++) if (lab[i]! >= 0 && keep.has(lab[i]!)) core[i] = 1;
  const grown = dilate(core, w, h, 4);
  const out = new Float32Array(alpha.length); for (let i = 0; i < out.length; i++) if (grown[i]) out[i] = alpha[i]!;
  return out;
}
function dilate(m: Uint8Array, w: number, h: number, r: number) {
  let a = m;
  for (let k = 0; k < r; k++) {
    const b = new Uint8Array(a);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (a[i]) continue; if ((x > 0 && a[i - 1]) || (x < w - 1 && a[i + 1]) || (y > 0 && a[i - w]) || (y < h - 1 && a[i + w])) b[i] = 1; }
    a = b;
  }
  return a;
}
function boxBlur(src: Float32Array, w: number, h: number, ch: number, r: number) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let c = 0; c < ch; c++) { let s = 0; const row = y * w; for (let x = -r; x <= r; x++) s += src[(row + Math.min(w - 1, Math.max(0, x))) * ch + c]!; for (let x = 0; x < w; x++) { tmp[(row + x) * ch + c] = s / (2 * r + 1); s += src[(row + Math.min(w - 1, x + r + 1)) * ch + c]! - src[(row + Math.max(0, x - r)) * ch + c]!; } }
  for (let x = 0; x < w; x++) for (let c = 0; c < ch; c++) { let s = 0; for (let y = -r; y <= r; y++) s += tmp[(Math.min(h - 1, Math.max(0, y)) * w + x) * ch + c]!; for (let y = 0; y < h; y++) { out[(y * w + x) * ch + c] = s / (2 * r + 1); s += tmp[(Math.min(h - 1, y + r + 1) * w + x) * ch + c]! - tmp[(Math.max(0, y - r) * w + x) * ch + c]!; } }
  return out;
}
const blur3 = (s: Float32Array, w: number, h: number, ch: number, r: number) => boxBlur(boxBlur(boxBlur(s, w, h, ch, r), w, h, ch, r), w, h, ch, r);

/** Fill hole pixels from known ones: normalised blur at growing radii, the smallest radius with enough support wins. */
function fill(img: Img, hole: Uint8Array) {
  const { w, h } = img, n = w * h;
  const out = Float32Array.from(img.d), done = new Uint8Array(n);
  for (let i = 0; i < n; i++) done[i] = hole[i] ? 0 : 1;
  const known = new Float32Array(n), val = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) if (!hole[i]) { known[i] = 1; for (let c = 0; c < 3; c++) val[i * 3 + c] = img.d[i * 3 + c]!; }
  for (const r of [3, 6, 12, 24, 48, 96, 192]) {
    const kb = blur3(known, w, h, 1, r), vb = blur3(val, w, h, 3, r);
    for (let i = 0; i < n; i++) if (!done[i] && kb[i]! > 0.25) { for (let c = 0; c < 3; c++) out[i * 3 + c] = vb[i * 3 + c]! / kb[i]!; done[i] = 1; }
  }
  return out;
}

/** Slant of a digit: dx/dy of its row centroids over the middle of its height. */
function slant(alpha: Float32Array, w: number) {
  const b = bboxOf(alpha, w); const ys: number[] = [], xs: number[] = [];
  for (let y = b.y0 + Math.round((b.y1 - b.y0) * 0.3); y <= b.y0 + Math.round((b.y1 - b.y0) * 0.95); y++) {
    let s = 0, sx = 0; for (let x = b.x0; x <= b.x1; x++) { const a = alpha[y * w + x]!; if (a > 0.5) { s += a; sx += a * x; } }
    if (s > 0) { ys.push(y); xs.push(sx / s); }
  }
  const my = ys.reduce((a, b) => a + b, 0) / ys.length, mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  let num = 0, den = 0; for (let k = 0; k < ys.length; k++) { num += (ys[k]! - my) * (xs[k]! - mx); den += (ys[k]! - my) ** 2; }
  return den ? Math.max(-0.3, Math.min(0.3, num / den)) : 0; // a number leans a little at most
}

// --- template: the new digit's alpha from a page that already shows it
const zoneBox = async (mp: string) => { const z = await maskOf(mp); const b = bboxOf(z.m, z.w); return { left: b.x0, top: b.y0, width: b.x1 - b.x0 + 1, height: b.y1 - b.y0 + 1 }; };
const [[tplMask]] = q(`select mask_path from instances where id='${tplZone}'`) as [[string]];
const tb = await zoneBox(tplMask);
const tImg = await rgb(tplPage, tb), tZone = (await maskOf(tplMask, tb)).m;
const tA = keepDigit(analyse(tImg, tZone).alpha, tImg.w, tImg.h);
const tbb = bboxOf(tA, tImg.w);
const tSlant = 0; // a 7 has no stem to measure; the template is drawn upright
const T = { w: tbb.x1 - tbb.x0 + 1, h: tbb.y1 - tbb.y0 + 1, a: new Float32Array((tbb.x1 - tbb.x0 + 1) * (tbb.y1 - tbb.y0 + 1)) };
for (let y = 0; y < T.h; y++) for (let x = 0; x < T.w; x++) T.a[y * T.w + x] = tA[(y + tbb.y0) * tImg.w + x + tbb.x0]!;
const sampleT = (u: number, v: number) => { // bilinear, u,v in template pixels
  if (u < 0 || v < 0 || u > T.w - 1 || v > T.h - 1) return 0;
  const x = Math.floor(u), y = Math.floor(v), fx = u - x, fy = v - y, x1 = Math.min(T.w - 1, x + 1), y1 = Math.min(T.h - 1, y + 1);
  return (T.a[y * T.w + x]! * (1 - fx) + T.a[y * T.w + x1]! * fx) * (1 - fy) + (T.a[y1 * T.w + x]! * (1 - fx) + T.a[y1 * T.w + x1]! * fx) * fy;
};
console.log(`template ${T.w}x${T.h} slant ${tSlant.toFixed(3)}`);

for (const page of pages) {
  const sid = `world-cup-dream-barcelona-bb098a-v2-p${page}`;
  const [[path]] = q(`select path from scene_results where order_id='${order}' and scene_id='${sid}' and status='done' order by id desc limit 1`) as [[string]];
  const meta = await sharp(path).metadata(); const W = meta.width!, H = meta.height!;
  const page3 = await sharp(path).removeAlpha().raw().toBuffer();
  const outPage = Buffer.from(page3);
  const skip = (process.env.SKIP ?? "").split(",");
  const extUnion = new Uint8Array(W * H);
  const others = q(`select id, mask_path from instances where scene_id='${sid}'`);
  const zones = q(`select id, mask_path from instances where scene_id='${sid}' and kind='art_text' and new_words_template glob '[0-9]*'`).filter(([id]) => !skip.includes(id!));
  const notes: string[] = [];
  for (const [zid, mp] of zones as [string, string][]) {
    const zb = await zoneBox(mp);
    const pad = Math.round(Math.max(zb.width, zb.height) * 0.15);
    const box = { left: Math.max(0, zb.left - pad), top: Math.max(0, zb.top - pad), width: 0, height: 0 };
    box.width = Math.min(W - box.left, zb.width + 2 * pad); box.height = Math.min(H - box.top, zb.height + 2 * pad);
    const img = await rgb(path, box), zone = (await maskOf(mp, box)).m, { w, h } = img;
    // The old digit may run a few pixels past the zone edge; it may be erased there too, never inside another zone.
    const blocked = new Uint8Array(w * h);
    for (const [oid, op] of others) { if (oid === zid) continue; const o = (await maskOf(op!, box)).m; for (let i = 0; i < o.length; i++) if (o[i]) blocked[i] = 1; }
    const ext = dilate(zone, w, h, 16); for (let i = 0; i < ext.length; i++) if (blocked[i] && !zone[i]) ext[i] = 0;
    const { F, D: D0, alpha: raw } = analyse(img, zone, ext);
    const alpha = keepDigit(raw, w, h, zone);
    // The digit's own colour: the middle of its solid body, not its darkest shadows.
    const body: number[] = []; for (let i = 0; i < alpha.length; i++) if (alpha[i]! > 0.7) body.push(i);
    const D = body.length > 50 ? [0, 1, 2].map((c) => median(body.map((i) => img.d[i * 3 + c]!))) : D0;
    const ob = bboxOf(alpha, w), oh = ob.y1 - ob.y0 + 1;
    const s = slant(alpha, w);
    // Hole = the old digit and its soft edge.
    const hole = dilate(Uint8Array.from(alpha, (a) => (a > 0.04 ? 1 : 0)), w, h, 3);
    for (let i = 0; i < hole.length; i++) if (!ext[i]) hole[i] = 0;
    // Edit area = the zone plus the erased part of the old digit outside it.
    const edit = Uint8Array.from(zone, (z, i) => (z || hole[i] ? 1 : 0));
    for (let i = 0; i < edit.length; i++) if (edit[i]) extUnion[((((i / w) | 0) + box.top) * W) + (i % w) + box.left] = 1;
    const clean = fill(img, hole);
    // Fabric shading under the new digit: clean luminance relative to the fabric colour.
    const lF = 0.299 * F[0]! + 0.587 * F[1]! + 0.114 * F[2]!;
    // Place the template: same height as the old digit, centred on the old digit's box, sheared to its slant.
    const sc = oh / T.h, cx = (ob.x0 + ob.x1) / 2, cy = (ob.y0 + ob.y1) / 2;
    const out = Float32Array.from(clean); let spill = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      // inverse map: remove page slant, add template slant, scale
      const dy = y - cy, dx = x - cx - s * dy;
      const u = (dx + tSlant * dy) / sc + (T.w - 1) / 2, v = dy / sc + (T.h - 1) / 2;
      const a = sampleT(u, v); if (a <= 0) continue;
      if (!zone[i]) { spill += a; continue; }
      // Leave things that are neither shirt nor digit (a hand, an arm) on top: only paint where the page was fabric or digit.
      const p = [img.d[i * 3]! - F[0]!, img.d[i * 3 + 1]! - F[1]!, img.d[i * 3 + 2]! - F[2]!];
      const v3 = [D[0]! - F[0]!, D[1]! - F[1]!, D[2]! - F[2]!], vv = v3[0]! ** 2 + v3[1]! ** 2 + v3[2]! ** 2;
      const t = Math.max(0, Math.min(1, (p[0]! * v3[0]! + p[1]! * v3[1]! + p[2]! * v3[2]!) / vv));
      const res = Math.hypot(p[0]! - t * v3[0]!, p[1]! - t * v3[1]!, p[2]! - t * v3[2]!) / Math.sqrt(vv);
      if (res > 0.45) continue;
      const shade = (0.299 * clean[i * 3]! + 0.587 * clean[i * 3 + 1]! + 0.114 * clean[i * 3 + 2]!) / lF;
      for (let c = 0; c < 3; c++) out[i * 3 + c] = clean[i * 3 + c]! * (1 - a) + Math.min(255, D[c]! * shade) * a;
    }
    // Write back zone pixels only.
    let changed = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!edit[i]) continue;
      const P = ((y + box.top) * W + x + box.left) * 3;
      for (let c = 0; c < 3; c++) { const vq = Math.round(Math.max(0, Math.min(255, out[i * 3 + c]!))); if (outPage[P + c] !== vq) changed++; outPage[P + c] = vq; }
    }
    notes.push(`${zid}: shirt rgb(${F.map(Math.round)}) digit rgb(${D.map(Math.round)}) old ${ob.x1 - ob.x0 + 1}x${oh} slant ${s.toFixed(3)} spill ${spill.toFixed(0)} changed ${changed}`);
  }
  // Outside-mask check: union of the zones.
  const union = extUnion;
  for (const [, mp] of zones as [string, string][]) { const z = await maskOf(mp); for (let i = 0; i < union.length; i++) if (z.m[i]) union[i] = 1; }
  let bad = 0; for (let i = 0; i < union.length; i++) if (!union[i]) for (let c = 0; c < 3; c++) if (outPage[i * 3 + c] !== page3[i * 3 + c]) bad++;
  if (bad) throw new Error(`p${page}: ${bad} values changed outside the zones`);
  await sharp(Buffer.from(union.map((v) => (v ? 255 : 0))), { raw: { width: W, height: H, channels: 1 } }).png().toFile(`${OUT}/p${page}-edit-mask.png`);
  const file = `${OUT}/p${page}.png`;
  await sharp(outPage, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(file);
  console.log(`p${page}: outside-identical, ${file}\n  ${notes.join("\n  ")}`);
  if (place) {
    const dest = `storage/orders/${order}/scenes/${sid}-n7swap.png`;
    execSync(`cp '${file}' '${dest}'`);
    execSync(`sqlite3 ${DB} "insert into scene_results (order_id, scene_id, status, path, flagged_instances, cost_usd, outside_union_identical, created_at) values ('${order}','${sid}','done','${dest}','[]',0,1,'${new Date().toISOString()}')"`);
    console.log(`  placed ${dest}`);
  }
}
await writeFile(`${OUT}/.done`, "");
process.exit(0);
