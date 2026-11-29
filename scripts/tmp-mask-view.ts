// One-off: page crop with a mask tinted on top, for checking a mask. usage: tmp-mask-view.ts page.png mask.png out.png [left top width height]
import sharp from "sharp";
const [page, mask, out, ...r] = process.argv.slice(2) as [string, string, string, ...string[]];
const m = await sharp(page).metadata();
const box = r.length ? { left: +r[0]!, top: +r[1]!, width: +r[2]!, height: +r[3]! } : { left: 0, top: 0, width: m.width!, height: m.height! };
const tint = await sharp(mask).flatten({ background: "#000" }).extract(box).greyscale().threshold(128).extractChannel(0).raw().toBuffer();
const rgba = Buffer.alloc(box.width * box.height * 4);
for (let i = 0; i < box.width * box.height; i++) { rgba[i * 4] = 0; rgba[i * 4 + 1] = 120; rgba[i * 4 + 2] = 255; rgba[i * 4 + 3] = tint[i] ? 110 : 0; }
const lay = await sharp(await sharp(page).extract(box).png().toBuffer()).composite([{ input: await sharp(rgba, { raw: { width: box.width, height: box.height, channels: 4 } }).png().toBuffer() }]).png().toBuffer();
await sharp(lay).resize({ width: Math.min(900, box.width) }).png().toFile(out);
