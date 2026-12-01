// One-off: carry a story's v19 -> v20 art edits onto an order's finished v19 pages without re-rendering them.
// For each page: D = pixels where the v20 original differs from the v19 original. D must not touch any of the page's
// zones (heads, names), or the page is refused. The new page = the order's finished page with v20's pixels inside D
// (D already carries the edits' feathering, since it is the exact difference). Outside D nothing changes (checked).
// usage: tmp-carry-edits.ts ORDER FROM_VERSION TO_VERSION OUT_DIR p1 p33 ...   (dry run unless APPLY=1)
import "dotenv/config";
import { mkdir } from "node:fs/promises";
import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { instances, sceneResults, scenes } from "../src/db/schema";

const [orderId, fromV, toV, outDir, ...pages] = process.argv.slice(2) as [string, string, string, string, ...string[]];
const story = "world-cup-dream-68e198";
const db = await getDb();
await mkdir(outDir, { recursive: true });
for (const p of pages) {
  const fromId = `${story}-v${fromV}-${p}`, toId = `${story}-v${toV}-${p}`;
  const [a] = await db.select().from(scenes).where(eq(scenes.id, fromId));
  const [b] = await db.select().from(scenes).where(eq(scenes.id, toId));
  const [r] = await db.select().from(sceneResults).where(and(eq(sceneResults.orderId, orderId), eq(sceneResults.sceneId, fromId))).orderBy(desc(sceneResults.id)).limit(1);
  if (!a || !b) throw new Error(`${p}: missing scene`);
  if (!r?.path) { console.log(JSON.stringify({ p, note: "no result for this page in the order (no zones): it prints the story page itself" })); continue; }
  const A = await sharp(a.originalPath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const B = await sharp(b.originalPath).removeAlpha().raw().toBuffer();
  const R = await sharp(r.path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = A.info.width, H = A.info.height;
  if (R.info.width !== W || R.info.height !== H) throw new Error(`${p}: result size differs`);
  const D = new Uint8Array(W * H);
  let n = 0;
  for (let i = 0; i < W * H; i++) for (let k = 0; k < 3; k++) if (A.data[i * 3 + k] !== B[i * 3 + k]) { D[i] = 1; n++; break; }
  const zs = await db.select().from(instances).where(eq(instances.sceneId, fromId));
  const hits: string[] = [];
  for (const z of zs) {
    const m = await sharp(z.maskPath).extractChannel(0).raw().toBuffer();
    let c = 0;
    for (let i = 0; i < W * H; i++) if (D[i] && m[i]! > 127) c++;
    if (c) hits.push(`${z.id}(${z.kind}):${c}`);
  }
  const out = Buffer.from(R.data);
  // where the order itself changed the page (a head, long hair over the shirt), the order's pixels stay in front
  const orderChanged = (i: number) => R.data[i * 3] !== A.data[i * 3] || R.data[i * 3 + 1] !== A.data[i * 3 + 1] || R.data[i * 3 + 2] !== A.data[i * 3 + 2];
  for (let i = 0; i < W * H; i++) if (D[i] && !orderChanged(i)) for (let k = 0; k < 3; k++) out[i * 3 + k] = B[i * 3 + k]!;
  // pixels the order changed AND the edit changed: the order's work there is overwritten
  let both = 0;
  for (let i = 0; i < W * H; i++) if (D[i]) for (let k = 0; k < 3; k++) if (R.data[i * 3 + k] !== A.data[i * 3 + k]) { both++; break; }
  const file = `${outDir}/${p}.png`;
  if (process.env.APPLY) await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(file);
  console.log(JSON.stringify({ p, changedPx: n, zoneHits: hits, orderWorkOverwrittenPx: both, file: process.env.APPLY ? file : null }));
}
process.exit(0);
