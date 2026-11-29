// One-off: queue chosen pages of an order for rendering again (the order's current scenes). usage: ORDER_ID PAGE...
import "dotenv/config";
import { JOB_ATTEMPTS, createQueue } from "../src/queue/render-queue";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
import { orderScenes } from "../src/db/schema";
import { eq } from "drizzle-orm";
const [orderId, ...pages] = process.argv.slice(2) as [string, ...string[]];
const db = await getDb();
const s = await loadSettings(db);
const links = await db.select().from(orderScenes).where(eq(orderScenes.orderId, orderId));
const q = createQueue(s.queue.name);
for (const p of pages) {
  const l = links.find((x) => x.sceneId.endsWith(`-p${p}`));
  if (!l) throw new Error(`page ${p} not in order`);
  await q.add("scene", { kind: "scene", orderId, sceneId: l.sceneId }, { attempts: JOB_ATTEMPTS, backoff: { type: "exponential", delay: 5000 }, removeOnComplete: 200, removeOnFail: 500 });
  console.log("queued", l.sceneId);
}
await q.close();
process.exit(0);
