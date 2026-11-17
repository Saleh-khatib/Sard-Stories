import { describe, expect, it } from "vitest";
import { getJob, listJobs, startJob, type Progress, type Registry } from "../src/server/jobs";

const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); };

describe("background jobs", () => {
  it("reports progress, then the result", async () => {
    const reg: Registry = new Map();
    let step: Progress = () => {};
    let finish: () => void = () => {};
    const job = startJob("detect", "s1", (p) => { step = p; return new Promise((r) => { finish = () => r({ heads: 6 }); }); }, reg);
    expect(job).toMatchObject({ kind: "detect", storyId: "s1", state: "running" });
    await until(() => true);
    step(2, 3, "Page 2 of 3");
    expect(getJob(job.id, reg)).toMatchObject({ state: "running", done: 2, total: 3, label: "Page 2 of 3" });
    finish();
    await until(() => getJob(job.id, reg)?.state === "done");
    expect(getJob(job.id, reg)).toMatchObject({ state: "done", result: { heads: 6 } });
    expect(getJob(job.id, reg)!.endedAt).not.toBeNull();
  });

  it("keeps the error message when the work fails", async () => {
    const reg: Registry = new Map();
    const job = startJob("tune", "s1", async () => { throw new Error("Tag at least two heads"); }, reg);
    await until(() => getJob(job.id, reg)?.state === "error");
    expect(getJob(job.id, reg)).toMatchObject({ state: "error", error: "Tag at least two heads" });
  });

  it("allows one running job per story", async () => {
    const reg: Registry = new Map();
    let finish: () => void = () => {};
    startJob("detect", "s1", () => new Promise<void>((r) => { finish = r; }), reg);
    expect(() => startJob("tune", "s1", async () => {}, reg)).toThrow(/already busy/);
    const other = startJob("tune", "s2", async () => {}, reg);
    expect(other.storyId).toBe("s2");
    await new Promise((r) => setTimeout(r, 0)); // the work starts on the next tick
    finish();
    await until(() => listJobs("s1", reg)[0]?.state === "done");
    expect(() => startJob("tune", "s1", async () => {}, reg)).not.toThrow();
    expect(listJobs("s1", reg)).toHaveLength(2);
  });

  it("returns copies, so callers cannot change a job", () => {
    const reg: Registry = new Map();
    const job = startJob("detect", "s1", () => new Promise(() => {}), reg);
    job.state = "done";
    expect(getJob(job.id, reg)!.state).toBe("running");
  });
});
