// One-off: counts grown long-hair pixels on dark (logo) and paper pixels of a page.
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { growHairMask, paperColour } from "../src/pipeline/hairmask";
import { readMaskBinary } from "../src/pipeline/maskops";
import { openDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
const [pagePath, maskPath] = process.argv.slice(2) as [string, string];
const s = (await loadSettings(openDb().db)).masking;
const page = await readFile(pagePath);
console.log("paper", await paperColour(page, s.hairGrowPaperMaxStd));
const g = await readMaskBinary((await growHairMask(await readFile(maskPath), [], s, page))!, 128);
const o = await readMaskBinary(await readFile(maskPath), 128);
const { data } = await sharp(page).removeAlpha().raw().toBuffer({ resolveWithObject: true });
let dark = 0, grown = 0, maxY = 0;
for (let i = 0; i < g.bin.length; i++) if (g.bin[i] && !o.bin[i]) { grown++; if (data[i*3]! + data[i*3+1]! + data[i*3+2]! < 150) dark++; maxY = Math.max(maxY, Math.floor(i / g.width)); }
console.log({ grown, dark, maxY, h: g.height });
process.exit(0);
