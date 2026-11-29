// One-off: the pages of an order being rendered now and the next ones waiting, in queue order.
import "dotenv/config";
import { getDb } from "../src/db/client";
import { withQueue } from "../src/server/render-queue";
import { loadSettings } from "../src/settings/load";
const orderId = process.argv[2]!;
const s = await loadSettings(await getDb());
const page = (j: { data: { orderId?: string; sceneId?: string } }) => j.data.orderId === orderId ? j.data.sceneId?.split("-").pop() : undefined;
await withQueue(s.queue.name, async (q) => {
  const active = (await q.getActive()).map(page).filter(Boolean);
  const waiting = (await q.getWaiting(0, 200)).map(page).filter(Boolean);
  console.log(`now: ${active.join(", ") || "-"} | next: ${waiting.slice(0, 3).join(", ") || "-"} | waiting ${waiting.length}`);
});
process.exit(0);
