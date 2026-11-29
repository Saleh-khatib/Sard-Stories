// One-off: write the OCR read-back crop for a zone at a few mask reaches (no model calls). usage: PAGE MASK OUTPREFIX reach...
import { readFile, writeFile } from "node:fs/promises";
import { binaryBBox, isolateMaskedCrop, readMaskBinary } from "../src/pipeline/maskops";
import { M1SettingsSchema } from "../src/settings/schema";
const [pageP, maskP, prefix, ...reaches] = process.argv.slice(2) as [string, string, string, ...string[]];
const s = M1SettingsSchema.parse({});
const page = await readFile(pageP);
const m = await readMaskBinary(await readFile(maskP), s.masking.maskThreshold);
const mb = binaryBBox(m.bin, m.width, m.height)!;
console.log("mask box", mb);
const pad = s.qa.ocrPadPct / 100, px = Math.round(mb.width * pad), py = Math.round(mb.height * pad);
const left = Math.max(0, mb.left - px), top = Math.max(0, mb.top - py);
const box = { left, top, width: Math.min(m.width - left, mb.width + 2 * px), height: Math.min(m.height - top, mb.height + 2 * py) };
for (const r of reaches) await writeFile(`${prefix}-${r}.png`, await isolateMaskedCrop(page, m.bin, m.width, box, Number(r)));
