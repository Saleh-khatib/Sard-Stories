// One-off: print each PDF page's text (pdfjs), for pages FROM..TO.
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readFile } from "node:fs/promises";
const [file, from, to] = process.argv.slice(2);
const doc = await getDocument({ data: new Uint8Array(await readFile(file)), verbosity: 0 }).promise;
console.log("pages", doc.numPages);
for (let n = Number(from); n <= Math.min(Number(to), doc.numPages); n++) {
  const p = await doc.getPage(n);
  const t = (await p.getTextContent()).items.map((i) => i.str).join(" ").replace(/\s+/g, " ").trim();
  const ops = await p.getOperatorList();
  const imgs = ops.fnArray.filter((f) => f === 85 || f === 82 || f === 86).length;
  console.log(`[${n}] imgs=${imgs} ${t.slice(0, 160)}`);
}
