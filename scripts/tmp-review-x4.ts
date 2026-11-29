// One-off: review sheet for a page re-upscale. For each page, finds where the OLD 4x page strayed most from the
// original and shows that spot from the old and the new 4x page side by side, plus the whole new page small.
// usage: tmp-review-x4.ts PAGES_TXT ORIG_DIR OLD_DIR NEW_DIR OUT_PREFIX [pages per sheet=8]
import sharp from "sharp";
import { readFileSync } from "node:fs";
const [list, origDir, oldDir, newDir, outPrefix, perS] = process.argv.slice(2) as string[];
const per = +(perS ?? 8);
const rows = readFileSync(list!, "utf8").trim().split("\n").map((l) => l.split(" ")).map(([n, p]) => ({ n: +n!, f: p!.split("/").pop()! }));
const T = 380; // tile size
const label = (t: string, w: number) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="26"><rect width="${w}" height="26" fill="black"/><text x="8" y="19" fill="white" font-size="16" font-family="Helvetica">${t}</text></svg>`);
const tiles: Buffer[] = [];
for (const { n, f } of rows) {
  const om = await sharp(`${origDir}/${f}`).metadata(); const W = om.width!, H = om.height!;
  const a = await sharp(`${origDir}/${f}`).removeAlpha().raw().toBuffer();
  const d = await sharp(`${oldDir}/${f}`).removeAlpha().resize(W, H).raw().toBuffer();
  const diff = Buffer.alloc(W * H);
  for (let i = 0; i < W * H; i++) diff[i] = Math.min(255, (Math.abs(a[i*3]!-d[i*3]!) + Math.abs(a[i*3+1]!-d[i*3+1]!) + Math.abs(a[i*3+2]!-d[i*3+2]!)) * 2);
  const b = await sharp(diff, { raw: { width: W, height: H, channels: 1 } }).blur(20).extractChannel(0).raw().toBuffer();
  let bi = 0; for (let i = 0; i < W * H; i++) if (b[i]! > b[bi]!) bi = i;
  const cs = Math.round(W * 0.18); // crop side in original pixels
  const cx = Math.min(W - cs, Math.max(0, (bi % W) - cs / 2)), cy = Math.min(H - cs, Math.max(0, ((bi / W) | 0) - cs / 2));
  const crop = async (dir: string) => { const m = await sharp(`${dir}/${f}`).metadata(); const k = m.width! / W; return sharp(`${dir}/${f}`).extract({ left: Math.round(cx * k), top: Math.round(cy * k), width: Math.round(cs * k), height: Math.round(cs * k) }).resize(T, T, { kernel: "lanczos3" }).png().toBuffer(); };
  const whole = await sharp(`${newDir}/${f}`).resize(T, T, { fit: "contain", background: "#fff" }).png().toBuffer();
  const row = await sharp({ create: { width: T * 3 + 16, height: T + 26, channels: 3, background: "#fff" } })
    .composite([{ input: label(`Page ${n}   old (anime) | new (general + patch) | whole new page`, T * 3 + 16), left: 0, top: 0 }, { input: await crop(oldDir!), left: 0, top: 26 }, { input: await crop(newDir!), left: T + 8, top: 26 }, { input: whole, left: 2 * T + 16, top: 26 }]).png().toBuffer();
  tiles.push(row);
}
for (let s = 0; s * per < tiles.length; s++) {
  const part = tiles.slice(s * per, s * per + per);
  const h = T + 26 + 10;
  await sharp({ create: { width: T * 3 + 16, height: h * part.length, channels: 3, background: "#fff" } }).composite(part.map((b, i) => ({ input: b, left: 0, top: i * h }))).png().toFile(`${outPrefix}-${s + 1}.png`);
}
console.log("sheets", Math.ceil(tiles.length / per));
