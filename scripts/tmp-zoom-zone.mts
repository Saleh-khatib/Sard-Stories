// One-off: zoom on a zone's top edge in the swap output, with the zone outline, to see leftovers.
import sharp from "sharp";
import { execSync } from "node:child_process";
const [zid, img, out] = process.argv.slice(2);
const mp = execSync(`sqlite3 storage/app.sqlite "select mask_path from instances where id='${zid}'"`).toString().trim();
const { data, info } = await sharp(mp).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0;
for (let i = 0; i < data.length; i++) if (data[i]! > 127) { const x = i % info.width, y = (i / info.width) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
const box = { left: x0 - 40, top: y0 - 60, width: x1 - x0 + 80, height: Math.round((y1 - y0) * 0.5) + 60 };
const edge = await sharp(mp).extract(box).extractChannel(0).convolve({ width: 3, height: 3, kernel: [-1, -1, -1, -1, 8, -1, -1, -1, -1] }).threshold(60).toBuffer();
const cyan = await sharp({ create: { width: box.width, height: box.height, channels: 3, background: "#00e5ff" } }).joinChannel(edge).png().toBuffer();
await sharp(await sharp(img!).extract(box).composite([{ input: cyan }]).png().toBuffer()).resize({ width: 800 }).toFile(out!);
console.log(out, box);
process.exit(0);
