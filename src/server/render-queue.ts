import type { Queue } from "bullmq";
import { createQueue, type RenderJob } from "../queue/render-queue";
import { ValidationError } from "./scenes";

const g = globalThis as unknown as { __renderQueue?: { name: string; queue: Queue<RenderJob> } };

/** The app's handle on the render queue (one per queue name, kept across hot reloads). */
export function renderQueue(name: string): Queue<RenderJob> {
  if (!g.__renderQueue || g.__renderQueue.name !== name) g.__renderQueue = { name, queue: createQueue(name) };
  return g.__renderQueue.queue;
}

/** Run a queue call, or say plainly that Redis is not there (a queue call would otherwise wait forever). */
export async function withQueue<T>(name: string, fn: (q: Queue<RenderJob>) => Promise<T>, ms = 5000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ValidationError("The job queue is not reachable: start Redis, then try again", 503)), ms); });
  try {
    return await Promise.race([fn(renderQueue(name)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** How many render workers are listening (0: jobs wait until one starts). Null when Redis cannot be reached. */
export async function workerCount(name: string): Promise<number | null> {
  try {
    return await withQueue(name, (q) => q.getWorkersCount(), 1500);
  } catch {
    return null;
  }
}
