// One-off: empty a paused queue's waiting jobs and queue every page of the order once (stays paused).
import "dotenv/config";
import { getDb } from "../src/db/client";
import { enqueueScenes } from "../src/queue/render-queue";
import { withQueue } from "../src/server/render-queue";
import { loadSettings } from "../src/settings/load";
const orderId = process.argv[2]!;
const db = await getDb();
const s = await loadSettings(db);
await withQueue(s.queue.name, async (q) => {
  if (!(await q.isPaused())) throw new Error("queue is not paused");
  if ((await q.getJobCounts("active")).active) throw new Error("a job is running");
  await q.drain();
  console.log("queued", await enqueueScenes(db, q, orderId), JSON.stringify(await q.getJobCounts("waiting", "active")), "paused", await q.isPaused());
});
process.exit(0);
