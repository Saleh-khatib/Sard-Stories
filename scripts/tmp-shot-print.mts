import { chromium } from "playwright-core";
const b = await chromium.launch({ channel: "chrome", headless: true });
const p = await b.newPage({ viewport: { width: 800, height: 800 }, deviceScaleFactor: 0.5 });
await p.goto("http://localhost:3000/orders/ord-2e9c4a2b/print", { waitUntil: "networkidle", timeout: 300000 });
await p.waitForSelector("[data-print-ready]", { timeout: 300000 }); const pages = p.locator("section");
console.log("count", await pages.count());
for (const n of [29, 30, 31, 32, 33, 34, 35, 36]) {
  const el = pages.nth(n - 1);
  await el.scrollIntoViewIfNeeded();
  await el.screenshot({ path: `out/nassr/pdfcheck/p${n}.png`, timeout: 120000 });
}
await b.close();
