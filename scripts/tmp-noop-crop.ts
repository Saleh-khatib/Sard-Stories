// Write the current page's pixels for a zone's crop box, to place as a no-op result (the zone already reads right).
import "dotenv/config";
import { and, desc, eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { instances, sceneRenders, sceneResults } from "../src/db/schema";
const [orderId, instanceId, out] = process.argv.slice(2) as [string, string, string];
const db = await getDb();
const [inst] = await db.select().from(instances).where(eq(instances.id, instanceId));
const [r] = await db.select().from(sceneRenders).where(and(eq(sceneRenders.orderId, orderId), eq(sceneRenders.instanceId, instanceId))).orderBy(desc(sceneRenders.id)).limit(1);
const [last] = await db.select().from(sceneResults).where(and(eq(sceneResults.orderId, orderId), eq(sceneResults.sceneId, inst!.sceneId))).orderBy(desc(sceneResults.id)).limit(1);
const box = (r!.inputs as { cropBox: { left: number; top: number; width: number; height: number } }).cropBox;
await sharp(last!.path!).extract(box).png().toFile(out);
console.log(JSON.stringify({ box, page: last!.path }));
process.exit(0);
