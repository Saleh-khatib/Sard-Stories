// One-off: moves chosen waiting pages of an order to the front of the render queue. usage: ORDER_ID PAGE...
import "dotenv/config";
import { getDb } from "../src/db/client";
import { withQueue } from "../src/server/render-queue";
import { loadSettings } from "../src/settings/load";
const [orderId, ...pages] = process.argv.slice(2) as [string, ...string[]];
const s = await loadSettings(await getDb());
await withQueue(s.queue.name, async (q) => {
  const waiting = await q.getWaiting(0, 500);
  for (const p of [...pages].reverse()) {
    const j = waiting.find((x) => x.data.orderId === orderId && "sceneId" in x.data && x.data.sceneId.endsWith(`-p${p}`));
    if (!j) { console.log(`p${p} not waiting`); continue; }
    await j.remove();
    await q.add(j.name, j.data, { ...j.opts, jobId: undefined, lifo: true });
    console.log(`p${p} to the front`);
  }
});
process.exit(0);
