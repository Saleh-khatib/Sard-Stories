// One-off: show what the render queue holds.
import "dotenv/config";
import { createQueue } from "../src/queue/render-queue";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
const s = await loadSettings(await getDb());
const q = createQueue(s.queue.name);
console.log(JSON.stringify(await q.getJobCounts()), "paused", await q.isPaused());
for (const st of ["active", "waiting", "delayed"] as const) for (const j of await q.getJobs([st])) console.log(st, j.id, j.data.kind, "sceneId" in j.data ? j.data.sceneId : "", "attempts", j.attemptsMade);
await q.close(); process.exit(0);
