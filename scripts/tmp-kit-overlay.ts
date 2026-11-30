// One-off: put the Barcelona kits (story v2 art) onto a page the order already finished on v1, keeping the child's
// painted face/hair exactly as it is. kit = where v2 art differs from v1 art; face = where the order's page differs
// from v1 art (grown by GROW px). Output = v2 art inside kit-and-not-face, the order's page everywhere else.
// A face-area pixel the face edit only redrew (within TOL of the old art, e.g. the collar) counts as kit, not face.
// usage: ORDER_ID PAGE [GROW] [TOL]
import { execSync } from "node:child_process";
import sharp from "sharp";

const [orderId, page, growArg] = process.argv.slice(2) as [string, string, string?];
const grow = Number(growArg ?? 8);
const tol = Number(process.argv[5] ?? 30);
const pad = page.padStart(3, "0");
const base = "storage/stories/world-cup-dream-barcelona-bb098a/versions";
const v1 = `${base}/v1/assets/pages/p${pad}.png`, v2 = `${base}/v2/assets/pages/p${pad}.png`;
const done = execSync(`sqlite3 storage/app.sqlite "select path from scene_results where order_id='${orderId}' and scene_id='world-cup-dream-barcelona-bb098a-v1-p${page}' and status='done' order by id desc limit 1"`).toString().trim();
if (!done) throw new Error(`no finished v1 page ${page}`);
const raw = async (f: string) => sharp(f).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const [a, b, c] = await Promise.all([raw(v1), raw(v2), raw(done)]);
const { width: W, height: H } = a.info;
if (b.info.width !== W || c.info.width !== W || b.info.height !== H || c.info.height !== H) throw new Error("sizes differ");
const n = W * H;
const face = Buffer.alloc(n), kit = new Uint8Array(n), touched = new Uint8Array(n);
for (let p = 0; p < n; p++) {
  const i = p * 3;
  const d = Math.max(Math.abs(c.data[i]! - a.data[i]!), Math.abs(c.data[i + 1]! - a.data[i + 1]!), Math.abs(c.data[i + 2]! - a.data[i + 2]!));
  if (d > tol) face[p] = 255;
  if (d > 0) touched[p] = 1;
  if (b.data[i] !== a.data[i] || b.data[i + 1] !== a.data[i + 1] || b.data[i + 2] !== a.data[i + 2]) kit[p] = 1;
}
// Grow the face area so its soft edge stays the order's own pixels.
const grown = await sharp(face, { raw: { width: W, height: H, channels: 1 } }).blur(Math.max(1, grow / 2)).extractChannel(0).raw().toBuffer();
const out = Buffer.from(c.data);
let fromKit = 0, overlap = 0;
for (let p = 0; p < n; p++) {
  if (!kit[p]) continue;
  if (grown[p]! > 8) { overlap++; continue; }
  out[p * 3] = b.data[p * 3]!; out[p * 3 + 1] = b.data[p * 3 + 1]!; out[p * 3 + 2] = b.data[p * 3 + 2]!;
  fromKit++;
}
// Every pixel is either the order's finished page or the v2 story art: check outside both edit areas nothing moved.
let bad = 0;
for (let p = 0; p < n; p++) if (!kit[p] && !touched[p]) for (let k = 0; k < 3; k++) if (out[p * 3 + k] !== a.data[p * 3 + k]) bad++;
if (bad) throw new Error(`pixels changed outside both edit areas: ${bad}`);
const dest = `storage/orders/${orderId}/scenes/world-cup-dream-barcelona-bb098a-v2-p${page}-kitover.png`;
await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(dest);
console.log(`p${page}: ${fromKit} kit px from v2 art, ${overlap} kit px kept as the order's (face area); ${dest}`);
process.exit(0);
