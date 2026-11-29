// One-off: a zoomed crop of a page with its zones tinted, with a 50 px grid in crop coordinates, to trace a polygon on.
import sharp from "sharp";
const [orig, out, left, top, w, h, k, ...masks] = process.argv.slice(2) as string[];
const L = +left!, T = +top!, W = +w!, H = +h!, K = +k!;
const ow = Math.round(W / K), oh = Math.round(H / K);
const cols = [[255, 60, 60], [60, 140, 255], [60, 220, 90]];
const layers = [];
for (const [j, m] of masks.entries()) {
  const d = await sharp(m!).extractChannel(0).extract({ left: L, top: T, width: W, height: H }).resize(ow, oh).raw().toBuffer();
  const rgba = Buffer.alloc(ow * oh * 4); const c = cols[j % 3]!;
  for (let i = 0; i < d.length; i++) if (d[i]! > 127) { rgba[i*4]=c[0]!; rgba[i*4+1]=c[1]!; rgba[i*4+2]=c[2]!; rgba[i*4+3]=90; }
  layers.push({ input: rgba, raw: { width: ow, height: oh, channels: 4 as const } });
}
let grid = `<svg width="${ow}" height="${oh}">`;
for (let x = 0; x <= ow; x += 50) grid += `<line x1="${x}" y1="0" x2="${x}" y2="${oh}" stroke="yellow" stroke-width="1" opacity="0.6"/><text x="${x+2}" y="12" font-size="11" fill="yellow">${x}</text>`;
for (let y = 0; y <= oh; y += 50) grid += `<line x1="0" y1="${y}" x2="${ow}" y2="${y}" stroke="yellow" stroke-width="1" opacity="0.6"/><text x="2" y="${y-2}" font-size="11" fill="yellow">${y}</text>`;
grid += "</svg>";
layers.push({ input: Buffer.from(grid) } as never);
await sharp(orig!).extract({ left: L, top: T, width: W, height: H }).resize(ow, oh).composite(layers).png().toFile(out!);
console.log(ow, oh);
