// One-off: rebuild a ChatGPT kit with a square crop box (same centre), so the tool's square output keeps the framing.
// Usage: PAGE=<original page> tsx scripts/tmp-square-kit.ts <maskPng> <fromKitDir> <toKitDir>
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { cropBinary, extractPng, readMaskBinary } from "../src/pipeline/maskops";
import { outlineCrop } from "../src/pipeline/outline";
const [maskPath, from, to] = process.argv.slice(2) as [string, string, string];
const info = JSON.parse(await readFile(join(from, "info.json"), "utf8"));
const page = await readFile(process.env.PAGE!);
const meta = await sharp(page).metadata();
const b = info.box;
const side = Math.min(Math.max(b.width, b.height), meta.width!, meta.height!);
const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
const left = Math.round(Math.min(Math.max(0, cx - side / 2), meta.width! - side));
const top = Math.round(Math.min(Math.max(0, cy - side / 2), meta.height! - side));
const box = { left, top, width: side, height: side, ratio: "1:1" };
await mkdir(to, { recursive: true });
const crop = await extractPng(page, box);
const m = await readMaskBinary(await readFile(maskPath), 128);
const outlined = await outlineCrop(crop, cropBinary(m.bin, m.width, box), side, side);
await writeFile(join(to, "upload-1-original-crop.png"), crop);
await writeFile(join(to, "upload-2-outlined-crop.png"), await sharp(outlined).resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true }).png().toBuffer());
await copyFile(join(from, "upload-3-character-sheet.png"), join(to, "upload-3-character-sheet.png"));
await writeFile(join(to, "info.json"), JSON.stringify({ ...info, box }, null, 1));
console.log(JSON.stringify(box));
