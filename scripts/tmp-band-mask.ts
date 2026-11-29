// One-off: keep only the part of a mask between two straight lines y = y0 + slope*(x - x0) (upper and lower), inset px.
// usage: IN OUT x0 upperY lowerY slope inset
import sharp from "sharp";
const [inP, outP, x0s, ups, lows, sls, ins] = process.argv.slice(2) as string[];
const [x0, up, low, sl, inset] = [x0s, ups, lows, sls, ins].map(Number) as [number, number, number, number, number];
const { data, info } = await sharp(inP!).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
let before = 0, after = 0;
for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
  const i = y * info.width + x; if (data[i]! > 127) before++; else continue;
  const d = sl * (x - x0);
  if (y <= up + d + inset || y >= low + d - inset) data[i] = 0; else after++;
}
await sharp(data, { raw: { width: info.width, height: info.height, channels: 1 } }).png().toFile(outP!);
console.log(`${before} -> ${after} px`);
