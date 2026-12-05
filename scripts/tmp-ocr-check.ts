// One-off: OCR read-back of renamed art text. usage: tmp-ocr-check.ts "PAGE_PNG|x,y,w,h|EXPECTED" ...
import "dotenv/config";
import sharp from "sharp";
import { makeClient } from "../src/pipeline/genai";
import { exactMatch, readArtText } from "../src/pipeline/ocr";
import { loadSettings } from "../src/settings/load";
const s = await loadSettings();
const client = makeClient(s);
let ok = true;
for (const arg of process.argv.slice(2)) {
  const [file, box, expected] = arg.split("|") as [string, string, string];
  const [left, top, width, height] = box.split(",").map(Number) as [number, number, number, number];
  const png = await sharp(file).extract({ left, top, width, height }).png().toBuffer();
  const r = await readArtText(client, s, png, expected);
  const pass = r.reads.every((x) => exactMatch(x.text, expected, (s as { ocr?: { sameMarks?: string[] } }).ocr?.sameMarks ?? ["'’"]));
  ok &&= pass;
  console.log(`${pass ? "PASS" : "FAIL"} ${expected} <- ${r.reads.map((x) => JSON.stringify(x.text)).join(" / ")}`);
}
process.exit(ok ? 0 : 1);
