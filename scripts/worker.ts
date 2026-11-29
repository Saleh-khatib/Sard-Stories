import "dotenv/config";
import { join } from "node:path";
import { getDb } from "../src/db/client";
import { STORAGE_ROOT } from "../src/orders/service";
import { makeClient } from "../src/pipeline/genai";
import { startWorker } from "../src/queue/render-queue";
import { loadSettings } from "../src/settings/load";

// Long-running render worker (the "worker" container in Docker Compose). Needs Redis and Vertex credentials.
const db = await getDb();
const settings = await loadSettings(db);
// Development: KEEP_ATTEMPTS=1 keeps every candidate's model output and composite, rejected ones too, in the order's own
// folder (storage/orders/<id>/attempts, git-ignored: they hold the child's face).
const keep = process.env.KEEP_ATTEMPTS === "1";
const { close } = await startWorker({ db, clientFor: (s) => makeClient(s), queueName: settings.queue.name, root: STORAGE_ROOT, outDir: keep ? (orderId) => join(STORAGE_ROOT, "orders", orderId, "attempts") : undefined });
console.log(`worker up: queue "${settings.queue.name}", ${settings.queue.sceneConcurrency} scene(s) at a time, settings v${settings.version}${keep ? ", keeping attempts" : ""}`);
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => void close().then(() => process.exit(0)));
