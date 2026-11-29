// One-off: page sizes and text of chosen pages of a PDF.
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readFile } from "node:fs/promises";
const doc = await getDocument({ data: new Uint8Array(await readFile(process.argv[2])), verbosity: 0 }).promise;
console.log("pages", doc.numPages);
for (const n of process.argv.slice(3).map(Number)) {
  const p = await doc.getPage(n);
  const [, , w, h] = p.view;
  const t = (await p.getTextContent()).items.map((i) => i.str).join(" ").replace(/\s+/g, " ").trim();
  console.log(`[${n}] ${(w / 72 * 25.4).toFixed(1)}x${(h / 72 * 25.4).toFixed(1)}mm ${t.slice(0, 140)}`);
}
