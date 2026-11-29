// One-off: heat map of how much an upscale (shrunk back) differs from its original, at the original size.
// usage: tmp-diffmap.ts ORIG UP OUT [sigma]
import sharp from "sharp";
const [orig, up, out, sg] = process.argv.slice(2) as string[];
const m = await sharp(orig!).metadata(); const W = m.width!, H = m.height!;
const a = await sharp(orig!).removeAlpha().raw().toBuffer();
const d = await sharp(up!).removeAlpha().resize(W, H, { kernel: "lanczos3" }).raw().toBuffer();
const diff = Buffer.alloc(W * H);
for (let i = 0; i < W * H; i++) diff[i] = Math.min(255, Math.round((Math.abs(a[i*3]!-d[i*3]!) + Math.abs(a[i*3+1]!-d[i*3+1]!) + Math.abs(a[i*3+2]!-d[i*3+2]!)) / 3 * 8));
const b = await sharp(diff, { raw: { width: W, height: H, channels: 1 } }).blur(+(sg ?? 4)).extractChannel(0).raw().toBuffer();
const hist = new Array(8).fill(0); for (const v of b) hist[Math.min(7, v >> 5)]++;
console.log("hist (x8 scale, bins of 32):", hist.map((h) => (100 * h / (W * H)).toFixed(1)).join(" "));
await sharp(b, { raw: { width: W, height: H, channels: 1 } }).normalise().png().toFile(out!);
