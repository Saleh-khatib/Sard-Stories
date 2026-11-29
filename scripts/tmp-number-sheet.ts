// One-off: draw the found number boxes on each page for review.
import { readFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import sharp from "sharp";
const d = JSON.parse(await readFile("out/order-test/review/numbers.json", "utf8")) as Record<string, { sceneId: string; width: number; height: number; items: { where: string; box_2d: number[] }[] }>;
const T = 620;
const tiles: Buffer[] = [];
for (const [n, v] of Object.entries(d).sort((a, b) => +a[0] - +b[0])) {
  if (!v.items.length) continue;
  const path = execSync(`sqlite3 storage/app.sqlite "select original_path from scenes where id='${v.sceneId}'"`).toString().trim();
  const k = T / v.width, th = Math.round(v.height * k);
  const svg = v.items.map((it, i) => { const [y1, x1, y2, x2] = it.box_2d.map((q) => q / 1000) as [number, number, number, number]; return `<rect x="${x1 * T}" y="${y1 * th}" width="${(x2 - x1) * T}" height="${(y2 - y1) * th}" fill="none" stroke="#ff0" stroke-width="3"/><text x="${x1 * T}" y="${y1 * th - 4}" font-size="16" font-family="Arial" font-weight="bold" fill="#ff0" stroke="#000" stroke-width="0.6">${String.fromCharCode(97 + i)}</text>`; }).join("");
  tiles.push(await sharp(path).resize(T, th).composite([{ input: Buffer.from(`<svg width="${T}" height="${th}">${svg}<rect width="110" height="28" fill="#000c"/><text x="8" y="20" font-size="18" font-weight="bold" font-family="Arial" fill="#fff">Page ${n}</text></svg>`) }]).png().toBuffer());
}
const cols = 3, rows = Math.ceil(tiles.length / cols);
await sharp({ create: { width: cols * (T + 10), height: rows * (T + 10), channels: 3, background: "#222" } }).composite(tiles.map((t, i) => ({ input: t, left: (i % cols) * (T + 10), top: Math.floor(i / cols) * (T + 10) }))).png().toFile("out/order-test/review/numbers-found.png");
