// One-off: OCR read-back of an art-text zone (rule 7), cropped and isolated exactly as the render pipeline does it,
// read by every OCR model in Settings. IMAGE is the zone's crop of the page, at CROP_LEFT/CROP_TOP in page pixels.
// usage: IMAGE_PNG MASK_PNG "expected words" CROP_LEFT CROP_TOP [SAVE_PNG]
import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { makeClient } from "../src/pipeline/genai";
import { binaryBBox, cropBinary, isolateMaskedCrop, readMaskBinary } from "../src/pipeline/maskops";
import { readArtText } from "../src/pipeline/ocr";
import { loadSettings } from "../src/settings/load";

const [image, mask, expected, cl, ct, save] = process.argv.slice(2) as [string, string, string, string, string, string?];
const s = await loadSettings();
const { width = 0, height = 0 } = await sharp(image).metadata();
const box = { left: Number(cl), top: Number(ct), width, height };
const full = await readMaskBinary(await readFile(mask), s.masking.maskThreshold);
const bin = cropBinary(full.bin, full.width, box);
const mb = binaryBBox(bin, width, height);
if (!mb) throw new Error("mask is empty inside the crop");
const pad = s.qa.ocrPadPct / 100;
const padX = Math.round(mb.width * pad), padY = Math.round(mb.height * pad);
const left = Math.max(0, mb.left - padX), top = Math.max(0, mb.top - padY);
const textBox = { left, top, width: Math.min(width - left, mb.width + 2 * padX), height: Math.min(height - top, mb.height + 2 * padY) };
const png = await isolateMaskedCrop(await readFile(image), bin, width, textBox, s.qa.ocrMaskGrowPx);
if (save) await writeFile(save, png);
const r = await readArtText(makeClient(s), s, png, expected);
console.log(JSON.stringify({ expected, exact: r.exact, reads: r.reads.map((x) => x.error ?? x.text), costUsd: r.costUsd }));
process.exit(0);
