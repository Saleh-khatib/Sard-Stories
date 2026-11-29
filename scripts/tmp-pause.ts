import "dotenv/config";
import { getDb } from "../src/db/client";
import { withQueue } from "../src/server/render-queue";
import { loadSettings } from "../src/settings/load";
const s = await loadSettings(await getDb());
const what = process.argv[2];
await withQueue(s.queue.name, async (q) => { if (what === "pause") await q.pause(); else if (what === "resume") await q.resume(); console.log(JSON.stringify({ paused: await q.isPaused(), counts: await q.getJobCounts("waiting", "active", "delayed", "completed", "failed") })); });
process.exit(0);
