import { randomBytes } from "node:crypto";
import { ValidationError } from "./scenes";

/**
 * Long story jobs (head detection, tuning) run in the server process while the page polls their progress,
 * so the operator is never stuck behind one long request. One running job per story at a time.
 * Jobs live in memory: a server restart forgets them, and the work they finished is already in the database.
 */

export type JobKind = "detect" | "tune" | "import";
export type JobState = "running" | "done" | "error";
export interface JobRec {
  id: string;
  kind: JobKind;
  storyId: string;
  state: JobState;
  done: number;
  total: number;
  /** What it is doing now, e.g. "Page 12 of 67". */
  label: string;
  result: unknown;
  error: string | null;
  startedAt: string;
  endedAt: string | null;
}
export type Progress = (done: number, total: number, label?: string) => void;
export type Registry = Map<string, JobRec>;

const KEEP_FINISHED = 20;

/** One registry per server process; kept on globalThis so dev reloads and separate route bundles share it. */
export function registry(): Registry {
  const g = globalThis as typeof globalThis & { __sardJobs?: Registry };
  g.__sardJobs ??= new Map();
  return g.__sardJobs;
}

export function startJob(kind: JobKind, storyId: string, run: (progress: Progress) => Promise<unknown>, reg: Registry = registry()): JobRec {
  const busy = [...reg.values()].find((j) => j.storyId === storyId && j.state === "running");
  if (busy) throw new ValidationError(`This story is already busy (${({ detect: "detecting heads", tune: "tuning", import: "importing a PDF" } as const)[busy.kind]}). Wait for it to finish.`, 409);
  const job: JobRec = { id: `job-${randomBytes(6).toString("hex")}`, kind, storyId, state: "running", done: 0, total: 0, label: "Starting", result: null, error: null, startedAt: new Date().toISOString(), endedAt: null };
  reg.set(job.id, job);
  const progress: Progress = (done, total, label) => { job.done = done; job.total = total; if (label) job.label = label; };
  void Promise.resolve()
    .then(() => run(progress))
    .then((result) => { job.state = "done"; job.result = result ?? null; job.label = "Finished"; })
    .catch((e: unknown) => { job.state = "error"; job.error = e instanceof Error ? e.message : String(e); job.label = "Failed"; })
    .finally(() => { job.endedAt = new Date().toISOString(); prune(reg); });
  return { ...job };
}

export function getJob(id: string, reg: Registry = registry()): JobRec | null {
  const j = reg.get(id);
  return j ? { ...j } : null;
}

/** A story's jobs, newest first. */
export function listJobs(storyId: string, reg: Registry = registry()): JobRec[] {
  return [...reg.values()].filter((j) => j.storyId === storyId).sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map((j) => ({ ...j }));
}

function prune(reg: Registry) {
  const finished = [...reg.values()].filter((j) => j.state !== "running").sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  for (const j of finished.slice(KEEP_FINISHED)) reg.delete(j.id);
}

/** Whether a job of one of these kinds is running for any story (the masking service answers slowly while it works). */
export function anyRunning(kinds: JobKind[], reg: Registry = registry()): boolean {
  return [...reg.values()].some((j) => j.state === "running" && kinds.includes(j.kind));
}
