// One-off: re-run the art-text read-back on a finished page with the current Settings (no image generation).
// usage: tmp-ocr-check.ts PAGE.png MASK.png EXPECTED
import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
import { makeClient } from "../src/pipeline/genai";
import { binaryBBox, isolateMaskedCrop, readMaskBinary } from "../src/pipeline/maskops";
import { readArtText } from "../src/pipeline/ocr";
const [pageP, maskP, expected] = process.argv.slice(2) as [string, string, string];
const s = await loadSettings(await getDb());
const page = await readFile(pageP);
const m = await readMaskBinary(await readFile(maskP), s.masking.maskThreshold);
const mb = binaryBBox(m.bin, m.width, m.height)!;
const pad = s.qa.ocrPadPct / 100, px = Math.round(mb.width * pad), py = Math.round(mb.height * pad);
const left = Math.max(0, mb.left - px), top = Math.max(0, mb.top - py);
const box = { left, top, width: Math.min(m.width - left, mb.width + 2 * px), height: Math.min(m.height - top, mb.height + 2 * py) };
const crop = await isolateMaskedCrop(page, m.bin, m.width, box, s.qa.ocrMaskGrowPx);
await writeFile("out/order-test/review/ocr-crop.png", crop);
const r = await readArtText(makeClient(s), s, crop, expected);
console.log("exact", r.exact, JSON.stringify(r.reads.map((x) => [x.model, x.text, x.error])), "$" + r.costUsd.toFixed(4));
process.exit(0);
