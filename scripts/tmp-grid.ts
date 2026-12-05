import sharp from "sharp";
import { execSync } from "node:child_process";
const pages = process.argv.slice(2).map(Number);
const c: sharp.OverlayOptions[] = [];
for (const [i, n] of pages.entries()) {
  const src = execSync(`sqlite3 storage/app.sqlite "select image_path from story_pages where story_id='al-nassr-dream-1d4bd5' and number=${n}"`).toString().trim();
  const S = 1000, k = S / 4096;
  let lines = "";
  for (let v = 512; v < 4096; v += 512) lines += `<line x1="${v * k}" y1="0" x2="${v * k}" y2="${S}" stroke="cyan" stroke-width="1"/><line x1="0" y1="${v * k}" x2="${S}" y2="${v * k}" stroke="cyan" stroke-width="1"/><text x="${v * k + 2}" y="12" font-size="11" fill="cyan">${v}</text><text x="2" y="${v * k - 2}" font-size="11" fill="cyan">${v}</text>`;
  const svg = Buffer.from(`<svg width="${S}" height="${S}">${lines}<text x="10" y="40" font-size="30" fill="red">p${n}</text></svg>`);
  const img = await sharp(src).resize(S, S).composite([{ input: svg }]).png().toBuffer();
  c.push({ input: img, left: (i % 2) * 1010, top: Math.floor(i / 2) * 1010 });
}
await sharp({ create: { width: 2010, height: Math.ceil(pages.length / 2) * 1010, channels: 3, background: "#fff" } }).composite(c).png().toFile(`out/nassr/grid-${pages.join("-")}.png`);
