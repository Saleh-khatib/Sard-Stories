// One-off: merge several full-page candidates that each changed a different region into one page (lossless).
// usage: tmp-merge-edits.ts ORIGINAL OUT cand1.png cand2.png ...
import sharp from "sharp";
const [orig, out, ...cands] = process.argv.slice(2) as string[];
const m = await sharp(orig!).metadata();
const base = await sharp(orig!).removeAlpha().raw().toBuffer();
const res = Buffer.from(base);
let changed = 0;
for (const c of cands) {
  const b = await sharp(c).removeAlpha().raw().toBuffer();
  for (let i = 0; i < b.length; i += 3) if (b[i] !== base[i] || b[i + 1] !== base[i + 1] || b[i + 2] !== base[i + 2]) { res[i] = b[i]!; res[i + 1] = b[i + 1]!; res[i + 2] = b[i + 2]!; changed++; }
}
await sharp(res, { raw: { width: m.width!, height: m.height!, channels: 3 } }).png({ compressionLevel: 9 }).toFile(out!);
console.log("changed pixels", changed, "of", m.width! * m.height!);
