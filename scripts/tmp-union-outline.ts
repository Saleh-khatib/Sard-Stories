// One-off: widen a kit's zone to also cover other zones (e.g. the shirt name), rewrite the hair mask and the outlined crop.
// Usage: tsx scripts/tmp-union-outline.ts <orderId> <instanceId> <kitDir> <otherMaskPng>...
import { readFile, writeFile, copyFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { STORAGE_ROOT } from "../src/orders/service";
import { cropBinary, extractPng, readMaskBinary } from "../src/pipeline/maskops";
import { outlineCrop } from "../src/pipeline/outline";
const [orderId, instanceId, kit, ...others] = process.argv.slice(2) as [string, string, string, ...string[]];
const hairPath = join(STORAGE_ROOT, "orders", orderId, "masks", `${instanceId}-hair.png`);
if (!existsSync(hairPath + ".orig.png")) await copyFile(hairPath, hairPath + ".orig.png");
const { data, info } = await sharp(await readFile(hairPath + ".orig.png")).greyscale().raw().toBuffer({ resolveWithObject: true });
for (const o of others) {
  const m = await sharp(await readFile(o)).greyscale().resize(info.width, info.height).raw().toBuffer();
  for (let i = 0; i < m.length; i++) if (m[i]! > 127) data[i] = 255;
}
const union = await sharp(data, { raw: { width: info.width, height: info.height, channels: 1 } }).png().toBuffer();
await writeFile(hairPath, union);
const box = JSON.parse(await readFile(join(kit, "info.json"), "utf8")).box;
const m = await readMaskBinary(union, 128);
const scenePage = process.env.PAGE!;
const crop = await extractPng(await readFile(scenePage), box);
const outlined = await outlineCrop(crop, cropBinary(m.bin, m.width, box), box.width, box.height);
await writeFile(join(kit, "upload-2-outlined-crop.png"), await sharp(outlined).resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true }).png().toBuffer());
console.log("union written", hairPath);
