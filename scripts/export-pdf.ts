// Prints an order's book to a PDF (lossless pictures, real type) from the running app. usage: ORDER_ID [BASE_URL]
import "dotenv/config";
import { getDb } from "../src/db/client";
import { exportBookPdf } from "../src/orders/pdf";
const [orderId, base = "http://localhost:3000"] = process.argv.slice(2);
if (!orderId) throw new Error("usage: export-pdf ORDER_ID [BASE_URL]");
const t = Date.now();
const r = await exportBookPdf(await getDb(), orderId, base);
console.log(JSON.stringify({ path: r.path, mb: Math.round(r.bytes / 1e6), pages: r.pages, lowest: r.lowest, under300: r.dpi.filter((d) => d.dpi < 300), seconds: Math.round((Date.now() - t) / 1000) }, null, 1));
process.exit(0);
