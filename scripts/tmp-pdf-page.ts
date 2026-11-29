// One-off: render one PDF sheet at a given pixel width, with and without its letters. usage: PDF INDEX(0-based|last) WIDTH OUTPREFIX
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { openPdf } from "../src/pipeline/pdf-read";
const [file, idxS, wS, out] = process.argv.slice(2) as [string, string, string, string];
const data = new Uint8Array(await readFile(file));
const doc = await openPdf(data.slice());
const idx = idxS === "last" ? doc.sheets - 1 : Number(idxS);
const sh = await doc.sheet(idx);
const W = Number(wS), scale = W / sh.widthPt, H = Math.round(sh.heightPt * scale);
console.log("sheets", doc.sheets, "index", idx, "pt", sh.widthPt, sh.heightPt, "images", sh.images.map((i) => `${i.name}:${i.widthPx}x${i.heightPx}`).join(" "), "glyphs", sh.glyphs.length);
const art = await doc.render(idx, { scale, width: W, height: H, offsetX: 0, offsetY: 0 }, new Set());
await sharp(art.data, { raw: { width: art.width, height: art.height, channels: art.channels } }).png().toFile(`${out}-art.png`);
// Full page with letters, via plain pdf.js.
const pdf = await getDocument({ data: data.slice(), verbosity: 0 }).promise;
const page = await pdf.getPage(idx + 1);
const vp = page.getViewport({ scale });
const factory = (pdf as unknown as { canvasFactory: { create: (w: number, h: number) => { canvas: unknown; context: { getImageData: (x: number, y: number, w: number, h: number) => { data: Uint8ClampedArray } } } } }).canvasFactory;
const c = factory.create(Math.round(vp.width), Math.round(vp.height));
await page.render({ canvasContext: c.context as never, viewport: vp, canvas: c.canvas as never } as never).promise;
const px = c.context.getImageData(0, 0, Math.round(vp.width), Math.round(vp.height)).data;
await sharp(Buffer.from(px.buffer), { raw: { width: Math.round(vp.width), height: Math.round(vp.height), channels: 4 } }).png().toFile(`${out}-full.png`);
await doc.close();
process.exit(0);
