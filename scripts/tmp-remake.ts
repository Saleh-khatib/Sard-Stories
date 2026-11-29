// One-off: drop the queued pages of a paused order, move every current sheet to the history and queue new sheets.
import "dotenv/config";
import { eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { childProfiles, orders } from "../src/db/schema";
import { enqueueOrder } from "../src/queue/render-queue";
import { withQueue } from "../src/server/render-queue";
import { loadSettings } from "../src/settings/load";
const orderId = process.argv[2]!;
const db = await getDb();
const s = await loadSettings(db);
await withQueue(s.queue.name, async (q) => {
  const counts = await q.getJobCounts("active");
  if (counts.active) throw new Error(`${counts.active} job(s) still running`);
  await q.drain();
});
const at = new Date().toISOString();
for (const p of await db.select().from(childProfiles).where(eq(childProfiles.orderId, orderId))) {
  const moved = Object.entries(p.sheets ?? {}).map(([stage, r]) => ({ stage: stage as never, path: r!.path, costUsd: r!.costUsd, version: r!.version ?? 1, approved: r!.approved, replacedAt: at }));
  await db.update(childProfiles).set({ sheets: {}, sheetHistory: [...(p.sheetHistory ?? []), ...moved] }).where(eq(childProfiles.id, p.id));
}
await db.update(orders).set({ status: "sheets", lastError: null }).where(eq(orders.id, orderId));
await withQueue(s.queue.name, async (q) => { await enqueueOrder(q, orderId); await q.resume(); console.log(JSON.stringify(await q.getJobCounts("waiting", "active"))); });
process.exit(0);
