// One-off: take chosen pages of an order out of the render queue if they have not started. usage: ORDER_ID PAGE...
import "dotenv/config";
import { createQueue } from "../src/queue/render-queue";
import { loadSettings } from "../src/settings/load";
const [orderId, ...pages] = process.argv.slice(2) as [string, ...string[]];
const s = await loadSettings();
const q = createQueue(s.queue.name);
for (const j of await q.getJobs(["waiting", "delayed", "prioritized", "active"])) {
  const d = j.data as { orderId?: string; sceneId?: string };
  const p = d.sceneId?.split("-p").pop();
  if (d.orderId !== orderId || !p || !pages.includes(p)) continue;
  const state = await j.getState();
  if (state === "active") { console.log(`p${p} already painting`); continue; }
  await j.remove();
  console.log(`p${p} removed`);
}
await q.close();
process.exit(0);
