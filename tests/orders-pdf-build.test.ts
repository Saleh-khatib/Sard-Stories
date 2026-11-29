import { beforeEach, describe, expect, it, vi } from "vitest";
import { openMemoryDb, type Db } from "../src/db/client";
import { orders } from "../src/db/schema";

// The browser never finishes printing here, so a build stays "building" until the test releases it.
const launches = vi.hoisted(() => ({ count: 0, release: [] as ((e: Error) => void)[] }));
vi.mock("playwright-core", () => ({
  chromium: {
    launch: () => {
      launches.count++;
      return new Promise((_, reject) => launches.release.push(reject));
    },
  },
}));

const { startPdfBuild, pdfStatus } = await import("../src/orders/pdf");

describe("order PDF build", () => {
  let db: Db;
  beforeEach(async () => {
    db = await openMemoryDb();
    await db.insert(orders).values({ id: "ord-pdf", name: "Test", status: "done", settingsVersion: 1, createdAt: new Date().toISOString(), storyVersion: 3 });
    launches.count = 0;
  });

  it("runs one build per order: asking again joins the running build", async () => {
    const a = await startPdfBuild(db, "ord-pdf", "http://localhost");
    const b = await startPdfBuild(db, "ord-pdf", "http://localhost");
    expect(b).toBe(a);
    expect(a.state).toBe("building");
    await vi.waitFor(() => expect(launches.count).toBe(1));
    expect((await pdfStatus(db, "ord-pdf")).job?.startedAt).toBe(a.startedAt);

    // Once it fails, a new request starts a fresh build.
    launches.release.shift()?.(new Error("browser closed"));
    await vi.waitFor(() => expect(a.state).toBe("failed"));
    expect(a.error).toBe("browser closed");
    const c = await startPdfBuild(db, "ord-pdf", "http://localhost");
    expect(c).not.toBe(a);
    await vi.waitFor(() => expect(launches.count).toBe(2));
    launches.release.shift()?.(new Error("done"));
  });
});
