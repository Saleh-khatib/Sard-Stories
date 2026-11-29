// One-off: merge several masked composites of one page into one image; prove pixels outside the union of masks are the
// original's, and that the masks do not overlap. usage: ORIGINAL OUT  editPage:mask [editPage:mask...]
import sharp from "sharp";
const [orig, out, ...pairs] = process.argv.slice(2) as string[];
const O = await sharp(orig!).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = O.info; const N = W * H;
const res = Buffer.from(O.data); const owner = new Int16Array(N).fill(-1);
let overlap = 0;
for (const [k, pair] of pairs.entries()) {
  const [p, m] = pair.split(":") as [string, string];
  const E = await sharp(p).removeAlpha().raw().toBuffer(); const M = await sharp(m).extractChannel(0).raw().toBuffer();
  if (E.length !== N * 3 || M.length !== N) throw new Error(`${p} or ${m} is not ${W}x${H}`);
  let stray = 0;
  for (let i = 0; i < N; i++) {
    if (M[i]! > 127) { if (owner[i] !== -1) overlap++; owner[i] = k; for (let c = 0; c < 3; c++) res[i * 3 + c] = E[i * 3 + c]!; }
    else for (let c = 0; c < 3; c++) if (E[i * 3 + c] !== O.data[i * 3 + c]) stray++;
  }
  console.log(p.split("/").pop(), "changes outside its own mask:", stray);
}
let outside = 0; for (let i = 0; i < N; i++) if (owner[i] === -1) for (let c = 0; c < 3; c++) if (res[i * 3 + c] !== O.data[i * 3 + c]) outside++;
await sharp(res, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(out!);
console.log({ out, W, H, maskOverlapPx: overlap, changedOutsideMasks: outside });
