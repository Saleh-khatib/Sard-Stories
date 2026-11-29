// One-off: removes chosen waiting pages of an order from the render queue. usage: ORDER_ID PAGE...
import "dotenv/config";
import { createQueue } from "../src/queue/render-queue";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
const [orderId, ...pages] = process.argv.slice(2) as [string, ...string[]];
const s = await loadSettings(await getDb());
const q = createQueue(s.queue.name);
for (const job of await q.getWaiting()) {
  const d = job.data as { orderId?: string; sceneId?: string };
  if (d.orderId === orderId && pages.some((p) => d.sceneId?.endsWith(`-p${p}`))) { await job.remove(); console.log("removed", d.sceneId); }
}
await q.close();
process.exit(0);
