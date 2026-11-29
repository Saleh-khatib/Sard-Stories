// One-off: merge the chosen Messi and Ronaldo composites into one page; check nothing outside their masks changed and
// that they do not touch the order zones. usage: ORIGINAL OUT pageA maskA pageB maskB [zoneMask...]
import sharp from "sharp";
const [orig, out, pa, ma, pb, mb, ...zones] = process.argv.slice(2) as string[];
const raw = async (p: string, ch?: number) => { const i = sharp(p); return (ch === 1 ? i.extractChannel(0) : i.removeAlpha()).raw().toBuffer({ resolveWithObject: true }); };
const O = await raw(orig!), A = await raw(pa!), B = await raw(pb!), MA = await raw(ma!, 1), MB = await raw(mb!, 1);
const { width: W, height: H } = O.info; const N = W * H;
const res = Buffer.from(O.data);
let outside = 0;
for (let i = 0; i < N; i++) {
  const inA = MA.data[i]! > 127, inB = MB.data[i]! > 127;
  for (let c = 0; c < 3; c++) {
    const j = i * 3 + c;
    if (inA) res[j] = A.data[j]!; else if (inB) res[j] = B.data[j]!;
    if (!inA && A.data[j] !== O.data[j]) outside++;
    if (!inB && B.data[j] !== O.data[j]) outside++;
  }
}
for (const z of zones) { const Z = await raw(z, 1); let ov = 0; for (let i = 0; i < N; i++) if (Z.data[i]! > 127 && (MA.data[i]! > 127 || MB.data[i]! > 127)) ov++; console.log("overlap with", z.split("/").pop(), ov); }
await sharp(res, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(out!);
let changedOutside = 0; for (let i = 0; i < N; i++) if (MA.data[i]! <= 127 && MB.data[i]! <= 127) for (let c = 0; c < 3; c++) if (res[i * 3 + c] !== O.data[i * 3 + c]) changedOutside++;
console.log({ W, H, candidateChangesOutsideOwnMask: outside, mergedChangesOutsideMasks: changedOutside });
