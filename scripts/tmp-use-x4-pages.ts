// One-off: point a story version's scenes at the Real-ESRGAN pages in pages-x4/ and resample their masks into masks-x4/.
// The old pages and masks stay where they are; only the DB paths and sizes change.
import "dotenv/config";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { eq, like } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { instances, scenes } from "../src/db/schema";
import { resampleMask } from "../src/pipeline/enhance";
const prefix = process.argv[2]!; // e.g. world-cup-dream-68e198-v3
const db = await getDb();
let n = 0, m = 0;
for (const sc of await db.select().from(scenes).where(like(scenes.id, `${prefix}-%`))) {
  if (sc.originalPath.includes("/pages-x4/")) continue;
  const big = join(dirname(sc.originalPath), "..", "pages-x4", basename(sc.originalPath)).replace("/pages/../", "/");
  if (!existsSync(big)) throw new Error(`missing ${big}`);
  const meta = await sharp(big).metadata();
  const ar = meta.width! / meta.height! / (sc.width / sc.height);
  if (Math.abs(ar - 1) > 0.002) throw new Error(`${sc.id}: proportions changed (${ar})`);
  for (const inst of await db.select().from(instances).where(eq(instances.sceneId, sc.id))) {
    const out = join(dirname(inst.maskPath), "..", "masks-x4", basename(inst.maskPath)).replace("/masks/../", "/");
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, await resampleMask(await readFile(inst.maskPath), meta.width!, meta.height!));
    await db.update(instances).set({ maskPath: out }).where(eq(instances.id, inst.id));
    m++;
  }
  await db.update(scenes).set({ originalPath: big, width: meta.width!, height: meta.height! }).where(eq(scenes.id, sc.id));
  n++;
}
console.log(`scenes ${n}, masks ${m}`);
process.exit(0);
