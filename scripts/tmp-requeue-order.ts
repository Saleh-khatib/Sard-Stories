// One-off: approve one person's sheets and queue every scene of the order again (each scene re-renders from the
// original page). usage: tmp-requeue-order.ts ORDER TAG
import "dotenv/config";
import { getDb } from "../src/db/client";
import { approveSheets } from "../src/orders/service";
import { createQueue, enqueueScenes } from "../src/queue/render-queue";
import { loadSettings } from "../src/settings/load";

const [orderId, tag] = process.argv.slice(2) as [string, string];
const db = await getDb();
const s = await loadSettings(db);
console.log(await approveSheets(db, orderId, tag));
const q = createQueue(s.queue.name);
console.log("queued", await enqueueScenes(db, q, orderId));
await q.close();
process.exit(0);
