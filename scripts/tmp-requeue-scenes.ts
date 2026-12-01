// One-off: queue chosen scenes of an order again (each re-renders from the original page). usage: ORDER pN [pN...]
import "dotenv/config";
import { eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { orderScenes } from "../src/db/schema";
import { createQueue } from "../src/queue/render-queue";
import { loadSettings } from "../src/settings/load";

const [orderId, ...pages] = process.argv.slice(2) as [string, ...string[]];
const db = await getDb();
const s = await loadSettings(db);
const links = await db.select().from(orderScenes).where(eq(orderScenes.orderId, orderId));
const q = createQueue(s.queue.name);
for (const p of pages) {
  const l = links.find((x) => x.sceneId.endsWith(`-${p}`));
  if (!l) throw new Error(`no scene ${p}`);
  await q.add("scene", { kind: "scene", orderId, sceneId: l.sceneId }, { attempts: 3, backoff: { type: "exponential", delay: 5000 }, removeOnComplete: 200, removeOnFail: 500 });
  console.log("queued", l.sceneId);
}
await q.close();
process.exit(0);
