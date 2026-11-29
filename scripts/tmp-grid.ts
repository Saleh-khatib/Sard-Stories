// One-off: draw a labelled grid over a crop of an image. usage: tmp-grid.ts IN OUT left top width height step [scale]
import sharp from "sharp";
const [inp, out, l, t, w, h, st, sc] = process.argv.slice(2) as [string, string, string, string, string, string, string, string?];
const L = +l!, T = +t!, W = +w!, H = +h!, S = +st!, K = +(sc ?? 2);
const lines: string[] = [];
for (let x = Math.ceil(L / S) * S; x <= L + W; x += S) lines.push(`<line x1="${(x - L) * K}" y1="0" x2="${(x - L) * K}" y2="${H * K}" stroke="cyan" stroke-width="1"/><text x="${(x - L) * K + 2}" y="12" fill="yellow" font-size="11">${x}</text>`);
for (let y = Math.ceil(T / S) * S; y <= T + H; y += S) lines.push(`<line x1="0" y1="${(y - T) * K}" x2="${W * K}" y2="${(y - T) * K}" stroke="cyan" stroke-width="1"/><text x="2" y="${(y - T) * K - 2}" fill="yellow" font-size="11">${y}</text>`);
const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W * K}" height="${H * K}">${lines.join("")}</svg>`);
await sharp(inp).extract({ left: L, top: T, width: W, height: H }).resize(W * K, H * K).composite([{ input: svg }]).png().toFile(out);
