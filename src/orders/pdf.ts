import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { desc, eq } from "drizzle-orm";
import { chromium } from "playwright-core";
import type { Db } from "../db/client";
import { orders, sceneResults } from "../db/schema";
import { STORAGE_ROOT } from "./service";
import { ValidationError } from "../server/scenes";
import { bookPages, coverPages, widthMmOf } from "../stories/book";
import { orderBook } from "./book";
import { loadSettings } from "../settings/load";
import { removeOlderPdfs, trimAttempts } from "./trim";

export type PageDpi = { page: string; dpi: number };
export type BookPdf = { path: string; bytes: number; pages: number; dpi: PageDpi[]; lowest: PageDpi | null };

/**
 * The effective print resolution of each book page: the picture's pixels across the millimetres it prints at.
 * A spread's half or a cover side prints at the same density as its whole picture.
 */
export async function bookDpi(db: Db, orderId: string): Promise<PageDpi[]> {
  const b = await orderBook(db, orderId);
  if (!b.pageSize) return [];
  const size = b.pageSize;
  const byId = new Map(b.pages.map((p) => [p.id, p]));
  const dpiOf = (pageId: string | null) => {
    const p = pageId ? byId.get(pageId) : undefined;
    return p ? Math.round((p.width / widthMmOf(size, p.layout)) * 25.4) : 0;
  };
  const inside = bookPages(b.pages, b.readingDirection === "rtl").map((p) => ({ page: `Page ${p.number}`, dpi: dpiOf(p.pageId) }));
  const cover = coverPages(b.pages, b.coverFront).map((c) => ({ page: c.side === "front" ? "Front cover" : "Back cover", dpi: dpiOf(c.pageId) }));
  return [...cover.slice(0, 1), ...inside, ...cover.slice(1)].filter((d) => d.dpi > 0);
}

/** Where an order's PDF for its current story version is kept (under the storage root, with its pictures), and the name it downloads as. */
export async function bookPdfPath(db: Db, orderId: string): Promise<{ path: string; fileName: string }> {
  const [o] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!o) throw new ValidationError("Order not found", 404);
  const v = o.storyVersion ?? 0;
  const safe = o.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "-") || orderId;
  return { path: join(STORAGE_ROOT, "orders", orderId, `book-v${v}.pdf`), fileName: `${safe}-v${v}.pdf` };
}

/**
 * Prints an order's book to a PDF with the browser, from the same print layout the app shows at
 * `/orders/<id>/print`: pictures at full stored resolution (PNG data kept lossless), text as real type.
 * `baseUrl` is where the app is served. Uses the computer's installed Google Chrome (`channel`).
 */
export async function exportBookPdf(db: Db, orderId: string, baseUrl: string, opts: { channel?: string; timeoutMs?: number } = {}): Promise<BookPdf> {
  const { path } = await bookPdfPath(db, orderId);
  await mkdir(dirname(path), { recursive: true });
  const timeout = opts.timeoutMs ?? 10 * 60_000;

  const browser = await chromium.launch({ channel: opts.channel ?? "chrome", headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(timeout);
    await page.goto(`${baseUrl}/orders/${encodeURIComponent(orderId)}/print`, { waitUntil: "load", timeout });
    await page.waitForSelector("[data-print-ready='1']", { timeout });
    const pages = await page.locator("section").count();
    // Each build writes its own temporary file, so a build can never mix with another's output.
    const tmp = `${path}.${process.pid}-${Date.now()}.part`;
    try {
      await page.pdf({ path: tmp, preferCSSPageSize: true, printBackground: true, timeout } as Parameters<typeof page.pdf>[0]);
      await rename(tmp, path);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
    // Free disk space now that the book is built (Settings > Orders > Disk space).
    const { orders: os } = await loadSettings(db);
    if (os.keepOnlyLatestPdf) await removeOlderPdfs(path);
    if (os.trimAttemptsAfterPdf) await trimAttempts(db, orderId);
    const dpi = await bookDpi(db, orderId);
    const lowest = dpi.reduce<PageDpi | null>((m, d) => (!m || d.dpi < m.dpi ? d : m), null);
    return { path, bytes: (await stat(path)).size, pages, dpi, lowest };
  } finally {
    await browser.close();
  }
}

/** A PDF build running (or just finished) on this server. One per order: asking again joins the running build. */
export type PdfJob = {
  orderId: string;
  version: number;
  state: "building" | "done" | "failed";
  startedAt: string;
  finishedAt: string | null;
  result: { bytes: number; pages: number; lowest: PageDpi | null; under300: PageDpi[] } | null;
  error: string | null;
};
/** The PDF already on disk for the order's current version; `stale` when a page was re-rendered after it was built. */
export type PdfFile = { bytes: number; builtAt: string; stale: boolean };
export type PdfStatus = { job: PdfJob | null; file: PdfFile | null };

// Kept on globalThis so the dev server's module reloads do not forget a build that is still running.
const g = globalThis as unknown as { __pdfJobs?: Map<string, PdfJob> };
const jobs = (g.__pdfJobs ??= new Map<string, PdfJob>());

/** What is known about an order's PDF: the build on this server (if any) and the file for its current version. */
export async function pdfStatus(db: Db, orderId: string): Promise<PdfStatus> {
  const { path } = await bookPdfPath(db, orderId);
  const [o] = await db.select({ storyVersion: orders.storyVersion }).from(orders).where(eq(orders.id, orderId)).limit(1);
  const job = jobs.get(orderId);
  const current = job && job.version === (o?.storyVersion ?? 0) ? job : null;
  const info = await stat(path).catch(() => null);
  if (!info) return { job: current, file: null };
  const [last] = await db.select({ at: sceneResults.createdAt }).from(sceneResults).where(eq(sceneResults.orderId, orderId)).orderBy(desc(sceneResults.createdAt)).limit(1);
  const stale = !!last && Date.parse(last.at) > info.mtimeMs;
  return { job: current, file: { bytes: info.size, builtAt: info.mtime.toISOString(), stale } };
}

/**
 * Starts building the order's PDF in the background and returns at once. While a build for the order is running,
 * this returns that build instead of starting a second one (a refresh or a second click joins it).
 */
export async function startPdfBuild(db: Db, orderId: string, baseUrl: string): Promise<PdfJob> {
  const running = jobs.get(orderId);
  if (running?.state === "building") return running;
  const [o] = await db.select({ storyVersion: orders.storyVersion }).from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!o) throw new ValidationError("Order not found", 404);
  const job: PdfJob = { orderId, version: o.storyVersion ?? 0, state: "building", startedAt: new Date().toISOString(), finishedAt: null, result: null, error: null };
  jobs.set(orderId, job);
  void exportBookPdf(db, orderId, baseUrl).then(
    (r) => Object.assign(job, { state: "done", finishedAt: new Date().toISOString(), result: { bytes: r.bytes, pages: r.pages, lowest: r.lowest, under300: r.dpi.filter((d) => d.dpi < 300) } }),
    (e: unknown) => Object.assign(job, { state: "failed", finishedAt: new Date().toISOString(), error: e instanceof Error ? e.message : String(e) }),
  );
  return job;
}
