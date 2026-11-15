import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

// Extracts the embedded raster images of each page to lossless PNG files (what the story importer will do).
const file = process.argv[2] ?? "storage/stories/world-cup.pdf";
const out = process.argv[3] ?? "storage/stories/world-cup/pages";
await mkdir(out, { recursive: true });
const doc = await getDocument({ data: new Uint8Array(await readFile(file)), useSystemFonts: true, verbosity: 0 }).promise;
const report: string[] = [];
for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const ops = await page.getOperatorList();
  let k = 0;
  for (let i = 0; i < ops.fnArray.length; i++) {
    if (ops.fnArray[i] !== OPS.paintImageXObject) continue;
    const name = (ops.argsArray[i] as unknown[])[0] as string;
    const obj = await new Promise<{ width: number; height: number; data?: Uint8ClampedArray; kind?: number; bitmap?: ImageBitmap } | null>((res) => page.objs.get(name, (o: unknown) => res(o as never)));
    if (!obj?.data) { report.push(`p${n}: image ${name} has no raw data`); continue; }
    const channels = obj.kind === 3 ? 4 : obj.kind === 2 ? 3 : 1;
    if (obj.data.length !== obj.width * obj.height * channels) { report.push(`p${n}: unexpected data length`); continue; }
    await sharp(Buffer.from(obj.data.buffer, obj.data.byteOffset, obj.data.length), { raw: { width: obj.width, height: obj.height, channels: channels as 1 | 3 | 4 } }).png({ compressionLevel: 9 }).toFile(join(out, `p${String(n).padStart(2, "0")}-${++k}.png`));
  }
}
await writeFile(join(out, "report.txt"), report.join("\n"));
console.log(`done, ${report.length} issue(s)`, report.slice(0, 5).join("; "));
