// One-off: place an outside tool's (ChatGPT) result for one flagged zone back onto the real page.
// 1. Find where the result sits on the crop (ChatGPT often re-frames): search scale + offset that best matches the
//    untouched background, scoring only pixels far from the head.
// 2. Scale the result DOWN onto the crop (refuses to enlarge, rule 3).
// 3. Mask = the kit's head zone, grown over the pixels the result changed that touch it (the old curls outside the
//    zone), closed and hole-filled, then composited through the pipeline's feathered composite.
// 4. Proves every pixel outside the mask is byte-identical to the page.
// Usage: tsx scripts/tmp-chatgpt-place.ts <kitPageDir> <resultImage> [growThreshold=40] [growPad=120]
/* eslint-disable @typescript-eslint/no-explicit-any */
import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { instances, scenes } from "../src/db/schema";
import { composite } from "../src/pipeline/composite";
import { outsideMaskDiff } from "../src/pipeline/qa";
import { loadSettings } from "../src/settings/load";

const [kit, resultPath, thrS, padS] = process.argv.slice(2) as [string, string, string?, string?];
const thr = Number(thrS ?? 40), growPad = Number(padS ?? 120);
const info = JSON.parse(await readFile(join(kit, "info.json"), "utf8"));
const box = info.box as { left: number; top: number; width: number; height: number };
const W = box.width, H = box.height;
const db = await getDb();
const settings = await loadSettings(db);
const [scene] = await db.select().from(scenes).where(eq(scenes.id, info.sceneId));
// PAGE: composite onto an earlier pass (e.g. a second kit for hair the first crop could not reach)
const page = await readFile(process.env.PAGE ?? scene!.originalPath);
const pm = await sharp(page).metadata();
const crop = await sharp(page).extract(box).removeAlpha().png().toBuffer();
const res = await sharp(await readFile(resultPath)).removeAlpha().png().toBuffer();
const rm = await sharp(res).metadata();
const RW = rm.width!, RH = rm.height!;
const zone = await sharp(await readFile(join(kit, "mask.png"))).greyscale().raw().toBuffer();

// Square max/min filter on a 0/255 one-channel mask (sharp's dilate/erode act on black for these buffers).
function morph(src: Uint8Array | Buffer, w: number, h: number, r: number, grow: boolean): Buffer {
  const pick = grow ? Math.max : Math.min, tmp = Buffer.alloc(w * h), out = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = src[y * w + x]!; for (let d = -r; d <= r; d++) { const xx = x + d; if (xx >= 0 && xx < w) v = pick(v, src[y * w + xx]!); } tmp[y * w + x] = v; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = tmp[y * w + x]!; for (let d = -r; d <= r; d++) { const yy = y + d; if (yy >= 0 && yy < h) v = pick(v, tmp[yy * w + x]!); } out[y * w + x] = v; }
  return out;
}
const growM = (b: Uint8Array | Buffer, w: number, h: number, r: number) => (r > 0 ? morph(b, w, h, r, true) : Buffer.from(b));
const shrinkM = (b: Uint8Array | Buffer, w: number, h: number, r: number) => (r > 0 ? morph(b, w, h, r, false) : Buffer.from(b));

// ---- 1. alignment -------------------------------------------------------------------------------------------
const grey = async (buf: Buffer, w: number, h: number) => sharp(buf).resize(w, h, { fit: "fill" }).greyscale().raw().toBuffer();
async function search(q: number, ks: number[], dxs: (k: number) => number[], dys: (k: number) => number[]) {
  const w = Math.round(W / q), h = Math.round(H / q);
  const o = await grey(crop, w, h);
  // far-from-head weight: exclude the zone dilated by 15% of the crop
  const zs = await sharp(zone, { raw: { width: W, height: H, channels: 1 } }).resize(w, h, { fit: "fill" }).toColourspace("b-w").raw().toBuffer();
  const far = growM(zs, w, h, Math.max(1, Math.round((0.15 * Math.max(W, H)) / q)));
  let best = { err: Infinity, k: 0, dx: 0, dy: 0 };
  for (const k of ks) {
    const sw = Math.round((RW * k) / q), sh = Math.round((RH * k) / q);
    const r = await grey(res, sw, sh);
    for (const dx of dxs(k)) for (const dy of dys(k)) {
      const ox = Math.round(dx / q), oy = Math.round(dy / q);
      const errs: number[] = [];
      for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
        if (far[y * w + x]! >= 128) continue;
        const rx = x - ox, ry = y - oy;
        if (rx < 0 || ry < 0 || rx >= sw || ry >= sh) { errs.push(255); continue; }
        errs.push(Math.abs(o[y * w + x]! - r[ry * sw + rx]!));
      }
      errs.sort((a, b) => a - b);
      const keep = errs.slice(0, Math.max(1, Math.floor(errs.length * 0.7)));
      const err = keep.reduce((a, b) => a + b, 0) / keep.length;
      if (err < best.err) best = { err, k, dx, dy };
    }
  }
  return best;
}
const range = (a: number, b: number, s: number) => { const out: number[] = []; for (let v = a; v <= b + 1e-9; v += s) out.push(+v.toFixed(4)); return out; };
const irange = (a: number, b: number, s: number) => [...new Set(range(a, b, s).map(Math.round))];
const fitW = W / RW, fitH = H / RH;
// ChatGPT keeps roughly the same framing: search scales near the fit, never above 1 (rule 3)
const k0 = Math.min(fitW, fitH) * 0.95, k1 = Math.min(1, Math.max(fitW, fitH) * 1.06);
let best = await search(Math.max(1, Math.min(8, Math.round(Math.min(W, H) / 60))), range(k0, k1, Math.max(0.001, (k1 - k0) / 30)), (k) => irange(Math.min(0, W - RW * k) - 40, 40, 8), (k) => irange(Math.min(0, H - RH * k) - 40, 40, 8));
const b1 = best;
best = await search(Math.min(2, Math.max(1, Math.round(Math.min(W, H) / 200))), range(Math.max(k0, b1.k - 0.02), Math.min(k1, b1.k + 0.02), 0.002), () => irange(b1.dx - 12, b1.dx + 12, 2), () => irange(b1.dy - 12, b1.dy + 12, 2));
const b2 = best;
best = await search(1, range(Math.max(k0, b2.k - 0.003), Math.min(k1, b2.k + 0.003), 0.001), () => irange(b2.dx - 3, b2.dx + 3, 1), () => irange(b2.dy - 3, b2.dy + 3, 1));
console.error(`align: scale ${best.k.toFixed(3)} offset ${best.dx},${best.dy} background error ${best.err.toFixed(1)} (coarse ${b1.err.toFixed(1)})`);
if (best.k > 1) throw new Error(`result would need enlarging x${best.k.toFixed(3)}: regenerate at a larger size (rule 3)`);

// ---- 2. aligned result on the crop (downscale only; uncovered pixels keep the original) ----------------------
const sw = Math.round(RW * best.k), sh = Math.round(RH * best.k);
const scaled = await sharp(res).resize(sw, sh, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
const oc = await sharp(crop).raw().toBuffer();
const al = Buffer.from(oc), covered = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const rx = x - best.dx, ry = y - best.dy;
  if (rx < 0 || ry < 0 || rx >= sw || ry >= sh) continue;
  covered[y * W + x] = 1;
  for (let c = 0; c < 3; c++) al[(y * W + x) * 3 + c] = scaled[(ry * sw + rx) * 3 + c]!;
}
// The pipeline feathers only where the mask meets its own outside. Where the mask runs into a crop side that is not the
// page edge it would cut hard (a box edge), so the result fades into the original over a band next to those sides.
const pmeta = { w: pm.width!, h: pm.height! };
const fadeB = Math.max(8, Math.round(Number(process.env.FADE ?? 0.08) * Math.min(W, H)));
const innerDist = (x: number, y: number) => Math.min(box.left > 0 ? x : 1e9, box.top > 0 ? y : 1e9, box.left + W < pmeta.w ? W - 1 - x : 1e9, box.top + H < pmeta.h ? H - 1 - y : 1e9);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const t = Math.min(1, innerDist(x, y) / fadeB);
  if (t >= 1) continue;
  const i = (y * W + x) * 3, e = t * t * (3 - 2 * t);
  for (let c = 0; c < 3; c++) al[i + c] = Math.round(oc[i + c]! + (al[i + c]! - oc[i + c]!) * e);
}
const aligned = await sharp(al, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
await writeFile(join(kit, "result-aligned.png"), aligned);

// ---- 3. mask: zone + changed pixels connected to it, near the head -------------------------------------------
const blurO = await sharp(crop).blur(1).raw().toBuffer(), blurA = await sharp(aligned).blur(1).raw().toBuffer();
const changed = (i: number) => Math.max(Math.abs(blurO[i * 3]! - blurA[i * 3]!), Math.abs(blurO[i * 3 + 1]! - blurA[i * 3 + 1]!), Math.abs(blurO[i * 3 + 2]! - blurA[i * 3 + 2]!)) > thr;
// the old curls in the ORIGINAL (brown, saturated, not bright): replaced even where Kian's new brown hair looks alike
const hairIn = (buf: Buffer, i: number) => {
  const r = buf[i * 3]! / 255, g = buf[i * 3 + 1]! / 255, b = buf[i * 3 + 2]! / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx < Number(process.env.HAIR_VMIN ?? 0.1) || mx > 0.8 || mx - mn < 0.35 * mx || mx !== r) return false;
  const hue = 60 * ((g - b) / (mx - mn));
  return hue >= 8 && hue <= 45;
};
const hairish = (i: number) => hairIn(oc, i);
let x0 = W, y0 = H, x1 = 0, y1 = 0;
for (let i = 0; i < W * H; i++) if (zone[i]! >= 128) { const x = i % W, y = (i / W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
// MINX: no mask left of this crop x (e.g. where the model drew something that is not in the story)
const minX = Number(process.env.MINX ?? 0);
const reach = (i: number) => { const x = i % W, y = (i / W) | 0; return x >= minX && x >= x0 - growPad && x <= x1 + growPad && y >= y0 - growPad && y <= y1 + growPad; };
// candidate pixels (changed, or old curls), widened by BRIDGE px so thin, broken strands still connect to the head
const cand = Buffer.alloc(W * H);
for (let i = 0; i < W * H; i++) if (covered[i] && reach(i) && (changed(i) || hairish(i))) cand[i] = 255;
const bridged = growM(cand, W, H, Number(process.env.BRIDGE ?? 6));
// other characters on the page (their story masks, widened a little) are never touched, except (BARRIER_HAIR=1) an old
// curl over them that the result shows as no hair, or (BARRIER_HAIR=changed) any pixel there the result really changed
const barrierOpen = (i: number) => process.env.BARRIER_HAIR === "changed" ? changed(i) : !!process.env.BARRIER_HAIR && hairish(i) && !hairIn(al, i);
const barrier = new Uint8Array(W * H);
for (const o of await db.select().from(instances).where(eq(instances.sceneId, info.sceneId))) {
  if (o.id === info.instanceId) continue;
  const om = await sharp(await readFile(o.maskPath)).greyscale().extract(box).toColourspace("b-w").raw().toBuffer();
  const og = growM(om.map((v) => (v >= 128 ? 255 : 0)), W, H, 4);
  // BARRIER_HAIR: an old curl drawn over another character's mask may still go, where the result shows no hair there
  for (let i = 0; i < W * H; i++) if (og[i]! >= 128 && zone[i]! < 128 && !barrierOpen(i)) barrier[i] = 1;
}
const seen = new Uint8Array(W * H), st: number[] = [];
for (let i = 0; i < W * H; i++) if (zone[i]! >= 128 && covered[i]) { seen[i] = 1; st.push(i); }
let grown = 0;
while (st.length) {
  const i = st.pop()!, x = i % W;
  for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
    if (j < 0 || j >= W * H || seen[j] || !covered[j] || barrier[j] || !reach(j) || bridged[j]! < 128) continue;
    seen[j] = 1; st.push(j); grown++;
  }
}
let m: Buffer = Buffer.alloc(W * H);
for (let i = 0; i < W * H; i++) m[i] = seen[i] ? 255 : 0;
// close gaps, then fill enclosed holes so no original curl shows through
m = growM(shrinkM(growM(m, W, H, 10), W, H, 10), W, H, Number(process.env.EDGE ?? 4));
const out = new Uint8Array(W * H), fs: number[] = [];
const pushO = (i: number) => { if (!out[i] && m[i]! < 128) { out[i] = 1; fs.push(i); } };
for (let x = 0; x < W; x++) { pushO(x); pushO((H - 1) * W + x); }
for (let y = 0; y < H; y++) { pushO(y * W); pushO(y * W + W - 1); }
while (fs.length) { const i = fs.pop()!, x = i % W; if (x > 0) pushO(i - 1); if (x < W - 1) pushO(i + 1); if (i >= W) pushO(i - W); if (i < W * (H - 1)) pushO(i + W); }
for (let i = 0; i < W * H; i++) m[i] = !out[i] && covered[i] && !barrier[i] ? 255 : 0; // masked or an enclosed hole, covered by the result, not another character
// mask pixels on a crop side that is not the page edge: the old hair may go on past the crop there
const edge = { left: 0, top: 0, right: 0, bottom: 0 };
for (let y = 0; y < H; y++) { if (box.left > 0 && m[y * W]! >= 128) edge.left++; if (box.left + W < pm.width! && m[y * W + W - 1]! >= 128) edge.right++; }
for (let x = 0; x < W; x++) { if (box.top > 0 && m[x]! >= 128) edge.top++; if (box.top + H < pm.height! && m[(H - 1) * W + x]! >= 128) edge.bottom++; }
const cropMask = await sharp(m, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
await writeFile(join(kit, "mask-final.png"), cropMask);
const pmRaw = Buffer.alloc(pm.width! * pm.height!);
for (let y = 0; y < H; y++) m.copy(pmRaw, (box.top + y) * pm.width! + box.left, y * W, y * W + W);
const pageMask = await sharp(pmRaw, { raw: { width: pm.width!, height: pm.height!, channels: 1 } }).png().toBuffer();

// ---- 4. composite + proof --------------------------------------------------------------------------------------
const comp = await composite(page, aligned, pageMask, box as any, settings, { matchSkin: !process.env.NOSKIN });
if (!comp.ok) throw new Error(comp.reason);
const diff = await outsideMaskDiff(page, comp.image, pageMask, settings.masking.maskThreshold);
await writeFile(join(kit, "page-final.png"), comp.image);
await sharp(comp.image).extract(box).png().toFile(join(kit, "crop-final.png"));
// review sheet: original | final | mask outline on final
const outline = await sharp(cropMask).resize(W, H).convolve({ width: 3, height: 3, kernel: [-1, -1, -1, -1, 8, -1, -1, -1, -1] }).threshold(40).toColourspace("b-w").raw().toBuffer();
const fin = await sharp(comp.image).extract(box).removeAlpha().raw().toBuffer();
const ov = Buffer.from(fin);
for (let i = 0; i < W * H; i++) if (outline[i]! > 128) { ov[i * 3] = 255; ov[i * 3 + 1] = 40; ov[i * 3 + 2] = 40; }
const th = 700, tw = Math.round((W * th) / H);
const parts = await Promise.all([crop, await sharp(fin, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer(), await sharp(ov, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()].map((b) => sharp(b).resize(tw, th).png().toBuffer()));
await sharp({ create: { width: tw * 3 + 20, height: th, channels: 3, background: "#111" } }).composite(parts.map((p, i) => ({ input: p, left: i * (tw + 10), top: 0 }))).png().toFile(join(kit, "review.png"));
console.log(JSON.stringify({ page: info.page, result: `${RW}x${RH}`, crop: `${W}x${H}`, scale: +best.k.toFixed(3), offset: [best.dx, best.dy], bgError: +best.err.toFixed(1), grownPx: grown, maskOnInnerEdge: edge, outsideIdentical: diff.identical }));
process.exit(0);
