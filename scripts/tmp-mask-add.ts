// One-off: add polygons (in the coordinates of a crop view, scaled back to the page) to a mask; the old mask is kept as .bak.png.
import { copyFile } from "node:fs/promises";
import sharp from "sharp";
const [mask, left, top, k, ...polys] = process.argv.slice(2) as [string, string, string, string, ...string[]];
const m = await sharp(mask).metadata();
const pts = polys.map((p) => p.split(" ").map((xy) => xy.split(",").map(Number)).map(([x, y]) => `${Math.round(x! * +k + +left)},${Math.round(y! * +k + +top)}`).join(" "));
const svg = `<svg width="${m.width}" height="${m.height}">${pts.map((p) => `<polygon points="${p}" fill="white"/>`).join("")}</svg>`;
await copyFile(mask, mask.replace(/\.png$/, ".bak.png"));
const add = await sharp(Buffer.from(svg)).greyscale().raw().toBuffer();
const cur = await sharp(mask).flatten({ background: "#000" }).greyscale().extractChannel(0).raw().toBuffer();
for (let i = 0; i < cur.length; i++) cur[i] = cur[i]! > 127 || add[i]! > 127 ? 255 : 0;
await sharp(cur, { raw: { width: m.width!, height: m.height!, channels: 1 } }).toColourspace("b-w").png({ compressionLevel: 9 }).toFile(mask + ".tmp.png");
await copyFile(mask + ".tmp.png", mask);
console.log("mask updated");
