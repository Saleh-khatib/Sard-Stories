// One-off: a ChatGPT kit for a whole shirt back (name + number as one area), cropped from the order's current page,
// so one manual edit fixes both and leaves no old digit pieces between them. Writes 1-original-crop, 2-outlined-crop,
// prompt.txt, info.json {box} and mask-full.png (the union, for tmp-place-manual.ts MASK=).
// usage: tmp-shirt-kit.ts PAGE_PNG NAME_MASK NUM_MASK OUT_DIR "NAME" "NUMBER"
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { cropBinary } from "../src/pipeline/maskops";
import { outlineCrop } from "../src/pipeline/outline";

const [pagePng, nameM, numM, outDir, name, num] = process.argv.slice(2) as [string, string, string, string, string, string];
const { width: W = 0, height: H = 0 } = await sharp(pagePng).metadata();
const read = async (f: string) => sharp(f).extractChannel(0).raw().toBuffer();
const [a, b] = await Promise.all([read(nameM), read(numM)]);
const bin = new Uint8Array(W * H);
let x0 = W, y0 = H, x1 = 0, y1 = 0;
for (let p = 0; p < bin.length; p++) if (a[p]! > 127 || b[p]! > 127) {
  bin[p] = 1;
  const x = p % W, y = (p / W) | 0;
  if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
}
// Square crop (ChatGPT answers in squares), same centre, 15% padding, kept inside the page.
const side = Math.min(W, H, Math.ceil(Math.max(x1 - x0 + 1, y1 - y0 + 1) * 1.3));
const cl = Math.max(0, Math.min(W - side, Math.round((x0 + x1) / 2 - side / 2))), ct = Math.max(0, Math.min(H - side, Math.round((y0 + y1) / 2 - side / 2)));
const c = { left: cl, top: ct, width: side, height: side, ratio: "1:1" };
const box = { left: c.left, top: c.top, width: c.width, height: c.height };
await mkdir(outDir, { recursive: true });
const crop = await sharp(pagePng).extract(box).png().toBuffer();
await writeFile(join(outDir, "1-original-crop.png"), crop);
await writeFile(join(outDir, "2-outlined-crop.png"), await outlineCrop(crop, cropBinary(bin, W, box), box.width, box.height));
await sharp(Buffer.from(bin.map((v) => (v ? 255 : 0))), { raw: { width: W, height: H, channels: 1 } }).png().toFile(join(outDir, "mask-full.png"));
await writeFile(join(outDir, "info.json"), JSON.stringify({ box, ratio: c.ratio }, null, 2));
await writeFile(join(outDir, "prompt.txt"),
  `Image 1 is an illustration crop of the back of a football shirt. Inside the area outlined in red in image 2, the shirt must show the name "${name}" with the number "${num}" below it, and nothing else: no leftover pieces, edges or shadows of any older letters or digits. Re-paint ONLY that area. Keep the same red colour, font style, letter height and placement as the name already on the shirt, centred, and keep the shirt's white fabric, folds, shading and lighting. Do not change anything outside the red outline. Image 2 is only a guide: the red line must NOT appear in your output. Keep exactly the same framing and size as image 1.`);
console.log(JSON.stringify({ outDir, box, ratio: c.ratio }));
process.exit(0);
