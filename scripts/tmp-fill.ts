// One-off: how much of its bounding box each character zone of a story version fills.
import { readFile } from "node:fs/promises";
import { like, eq, and } from "drizzle-orm";
import { openDb } from "../src/db/client";
import { instances } from "../src/db/schema";
import { binaryBBox, readMaskBinary } from "../src/pipeline/maskops";
const { db } = openDb();
const rows = await db.select().from(instances).where(and(like(instances.sceneId, `${process.argv[2]}%`), eq(instances.kind, "character")));
for (const r of rows) {
  const m = await readMaskBinary(await readFile(r.maskPath), 128);
  const b = binaryBBox(m.bin, m.width, m.height); if (!b) continue;
  let n = 0; for (const v of m.bin) n += v;
  console.log(r.sceneId.split("-").pop(), r.slotKey, (n / (b.width * b.height)).toFixed(2), b.width, b.height);
}
process.exit(0);
