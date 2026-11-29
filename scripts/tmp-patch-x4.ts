// One-off: keep the model upscale, but where it strays from the original over an area (smeared crowd patches from the
// PDF's JPEG blocks) swap in a plain Lanczos resize of the original, blended through a soft weight.
// usage: tmp-patch-x4.ts ORIG UP OUT [lo=4] [hi=7] [sigma=8] [open=6]   (lo/hi are mean abs differences, 0-255, after blur)
import sharp from "sharp";
const [orig, upP, outP, loS, hiS, sgS] = process.argv.slice(2) as string[];
const openR = +(process.argv[8] ?? 4), grow = +(process.argv[9] ?? 8);
const lo = +(loS ?? 4), hi = +(hiS ?? 7), sg = +(sgS ?? 8);
const m = await sharp(orig!).metadata(); const W = m.width!, H = m.height!;
const um = await sharp(upP!).metadata(); const UW = um.width!, UH = um.height!;
const a = await sharp(orig!).removeAlpha().raw().toBuffer();
const d = await sharp(upP!).removeAlpha().resize(W, H, { kernel: "lanczos3" }).raw().toBuffer();
const diff = Buffer.alloc(W * H);
for (let i = 0; i < W * H; i++) diff[i] = Math.min(255, Math.round((Math.abs(a[i*3]!-d[i*3]!) + Math.abs(a[i*3+1]!-d[i*3+1]!) + Math.abs(a[i*3+2]!-d[i*3+2]!)) / 3 * 8));
const b = await sharp(diff, { raw: { width: W, height: H, channels: 1 } }).blur(sg).extractChannel(0).raw().toBuffer();
const w = Buffer.alloc(W * H);
for (let i = 0; i < W * H; i++) { const v = b[i]! / 8; const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo))); w[i] = Math.round(255 * t * t * (3 - 2 * t)); }
// Opening (erode then dilate) drops thin shapes such as figure outlines, keeping only area-like patches; then grow a
// little so a patch's rim is covered, and soften.
// Keep only large connected areas (crowd patches); small bits along figures and faces drop out.
const minArea = +(process.argv[10] ?? 2500);
{
  const seen = new Uint8Array(W * H); const stack: number[] = [];
  for (let s0 = 0; s0 < W * H; s0++) {
    if (seen[s0] || w[s0]! < 64) continue;
    const comp: number[] = []; stack.push(s0); seen[s0] = 1;
    while (stack.length) { const i = stack.pop()!; comp.push(i); const x = i % W, y = (i / W) | 0;
      for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]] as const) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const j = yy * W + xx; if (!seen[j] && w[j]! >= 64) { seen[j] = 1; stack.push(j); } } }
    if (comp.length < minArea) for (const i of comp) w[i] = 0;
  }
  for (let i = 0; i < W * H; i++) if (w[i]! > 0 && w[i]! < 64) { /* faint fringe of a kept patch stays */ }
}
const opened = openR > 0 ? await sharp(await sharp(w, { raw: { width: W, height: H, channels: 1 } }).erode(openR).extractChannel(0).raw().toBuffer(), { raw: { width: W, height: H, channels: 1 } }).dilate(openR + grow).extractChannel(0).raw().toBuffer() : w;
const wg = await sharp(opened, { raw: { width: W, height: H, channels: 1 } }).blur(3).extractChannel(0).raw().toBuffer();
const wUp = await sharp(wg, { raw: { width: W, height: H, channels: 1 } }).resize(UW, UH, { kernel: "cubic" }).extractChannel(0).raw().toBuffer();
const up = await sharp(upP!).removeAlpha().raw().toBuffer();
const lz = await sharp(orig!).removeAlpha().resize(UW, UH, { kernel: "lanczos3" }).raw().toBuffer();
const out = Buffer.alloc(UW * UH * 3); let share = 0;
for (let i = 0; i < UW * UH; i++) { const t = wUp[i]! / 255; share += t; for (let c = 0; c < 3; c++) out[i*3+c] = Math.round(up[i*3+c]! * (1 - t) + lz[i*3+c]! * t); }
await sharp(out, { raw: { width: UW, height: UH, channels: 3 } }).png({ compressionLevel: 6 }).toFile(outP!);
await sharp(wg, { raw: { width: W, height: H, channels: 1 } }).png().toFile(outP!.replace(/\.png$/, ".weight.png"));
console.log(outP!.split("/").pop(), "patched share", (100 * share / (UW * UH)).toFixed(1) + "%");
