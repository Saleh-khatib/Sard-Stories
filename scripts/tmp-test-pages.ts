// One-off: run some pages of an order now (recorded as usual) and take their jobs out of the paused queue.
import "dotenv/config";
import { getDb } from "../src/db/client";
import { runSceneForOrder } from "../src/orders/service";
import { makeClient } from "../src/pipeline/genai";
import { withQueue } from "../src/server/render-queue";
import { loadSettings } from "../src/settings/load";
const [orderId, ...sceneIds] = process.argv.slice(2) as [string, ...string[]];
const db = await getDb();
const settings = await loadSettings(db);
await withQueue(settings.queue.name, async (q) => {
  for (const j of await q.getWaiting()) if (j.data.kind === "scene" && sceneIds.includes(j.data.sceneId)) await j.remove();
});
const client = makeClient(settings);
const outs = await Promise.all(sceneIds.map((sceneId) => runSceneForOrder({ db, client, settings, orderId, sceneId, outDir: `out/order-test/${sceneId}` })));
console.log(JSON.stringify(outs.map((o) => ({ scene: o.sceneId, status: o.status, cost: +o.costUsd.toFixed(3), identical: o.outsideUnionIdentical, results: o.results.map((r) => ({ id: r.instanceId, status: r.status, rounds: r.rounds, reasons: r.reasons.slice(0, 2) })) })), null, 1));
process.exit(0);
