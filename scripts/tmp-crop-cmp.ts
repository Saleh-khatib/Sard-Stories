// One-off: same fractional crop from several images, side by side with labels. usage: OUT x0 y0 w h label=file ...
import sharp from "sharp";
const [out, x0, y0, wf, hf, ...items] = process.argv.slice(2) as string[];
const tiles = await Promise.all(items.map(async (it) => {
  const [label, f] = it.split("=") as [string, string];
  const m = await sharp(f).metadata(); const W = m.width!, H = m.height!;
  const img = await sharp(f).extract({ left: Math.round(W * +x0!), top: Math.round(H * +y0!), width: Math.round(W * +wf!), height: Math.round(H * +hf!) }).resize({ width: 640, kernel: "lanczos3" }).png().toBuffer();
  const h = (await sharp(img).metadata()).height!;
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="${h}"><rect x="0" y="0" width="${label.length * 11 + 16}" height="28" fill="black" opacity="0.7"/><text x="8" y="20" fill="white" font-size="18" font-family="Helvetica">${label}</text></svg>`);
  return { b: await sharp(img).composite([{ input: svg }]).png().toBuffer(), h };
}));
const H = Math.max(...tiles.map((t) => t.h));
await sharp({ create: { width: 640 * tiles.length + 8 * (tiles.length - 1), height: H, channels: 3, background: "#fff" } }).composite(tiles.map((t, i) => ({ input: t.b, left: i * 648, top: 0 }))).png().toFile(out!);
