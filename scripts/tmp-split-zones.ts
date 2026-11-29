// One-off: make a scene's zones stop at each other. Each person keeps their own tight head outline (SAM, no growth);
// background claimed by two zones goes to the nearest head; then a gap is cleared between zones outside the heads.
// usage: OUTDIR GAP_PX zone1 tight1 zone2 tight2 ...   (writes OUTDIR/<zone basename>)
import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import { distanceToZero, invert } from "../src/pipeline/maskops";
const [outDir, gapS, ...rest] = process.argv.slice(2) as [string, string, ...string[]];
const gap = Number(gapS);
await mkdir(outDir, { recursive: true });
const read = async (p: string) => { const { data, info } = await sharp(p).extractChannel(0).raw().toBuffer({ resolveWithObject: true }); return { bin: Uint8Array.from(data, (v) => (v > 127 ? 1 : 0)), w: info.width, h: info.height }; };
const pairs: { name: string; zone: Uint8Array; tight: Uint8Array }[] = [];
let W = 0, H = 0;
for (let k = 0; k < rest.length; k += 2) {
  const z = await read(rest[k]!), t = await read(rest[k + 1]!);
  W = z.w; H = z.h;
  if (t.w !== W || t.h !== H) throw new Error("size mismatch");
  pairs.push({ name: rest[k]!.split("/").pop()!, zone: z.bin, tight: t.bin });
}
const N = W * H, n = pairs.length;
const distTight = pairs.map((p) => distanceToZero(invert(p.tight), W, H));
// 1. A zone also takes its own head where another zone had covered it (Dad's nose inside Mum's zone).
const anyZone = new Uint8Array(N);
for (const p of pairs) for (let i = 0; i < N; i++) if (p.zone[i]) anyZone[i] = 1;
const owner = new Int8Array(N).fill(-1);
for (let i = 0; i < N; i++) {
  if (!anyZone[i]) continue;
  const inTight = pairs.findIndex((p) => p.tight[i]);
  if (inTight >= 0 && (pairs[inTight]!.zone[i] || pairs.some((p) => p.zone[i]))) { owner[i] = inTight; continue; }
  let best = -1, bd = Infinity;
  for (let j = 0; j < n; j++) if (pairs[j]!.zone[i] && distTight[j]![i]! < bd) { bd = distTight[j]![i]!; best = j; }
  owner[i] = best;
}
const out = pairs.map((_, j) => Uint8Array.from(owner, (o) => (o === j ? 1 : 0)));
// 2. Clear a gap: drop non-head pixels closer than `gap` to another zone.
const distOthers = out.map((_, j) => { const u = new Uint8Array(N); out.forEach((o, k) => { if (k !== j) for (let i = 0; i < N; i++) if (o[i]) u[i] = 1; }); return distanceToZero(invert(u), W, H); });
out.forEach((o, j) => { for (let i = 0; i < N; i++) if (o[i] && !pairs[j]!.tight[i] && distOthers[j]![i]! < gap) o[i] = 0; });
for (const [j, p] of pairs.entries()) {
  let before = 0, after = 0; for (let i = 0; i < N; i++) { before += p.zone[i]!; after += out[j]![i]!; }
  await sharp(Buffer.from(out[j]!.map((v) => v * 255)), { raw: { width: W, height: H, channels: 1 } }).png().toFile(`${outDir}/${p.name}`);
  console.log(`${p.name}: ${before} -> ${after} px`);
}
for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) { let c = 0; for (let i = 0; i < N; i++) if (out[a]![i] && out[b]![i]) c++; console.log(`overlap ${pairs[a]!.name} / ${pairs[b]!.name}: ${c}`); }
