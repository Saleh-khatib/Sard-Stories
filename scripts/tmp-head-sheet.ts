// One-off: contact sheets of head crops with index, page and guessed label (for reviewing a story's head tags).
import sharp from "sharp";
import { readFileSync } from "node:fs";
const [matchFile, outPrefix] = process.argv.slice(2) as [string, string];
const rows = JSON.parse(readFileSync(matchFile, "utf8")) as { page: number; label: string; sim: number; crop: string }[];
const per = 30, cols = 6, cell = 200, labelH = 34;
for (let s = 0; s * per < rows.length; s++) {
  const part = rows.slice(s * per, (s + 1) * per);
  const H = Math.ceil(part.length / cols) * (cell + labelH);
  const comps = [];
  for (const [k, r] of part.entries()) {
    const i = s * per + k, x = (k % cols) * cell, y = Math.floor(k / cols) * (cell + labelH);
    comps.push({ input: await sharp(r.crop).resize(cell - 8, cell - 8, { fit: "contain", background: "#fff" }).png().toBuffer(), left: x + 4, top: y + 4 });
    const svg = `<svg width="${cell}" height="${labelH}"><rect width="100%" height="100%" fill="#222"/><text x="6" y="23" font-size="18" font-family="Helvetica" fill="#fff">#${i} p${r.page} ${r.label.slice(0, 9)} ${r.sim.toFixed(2)}</text></svg>`;
    comps.push({ input: Buffer.from(svg), left: x, top: y + cell });
  }
  await sharp({ create: { width: cols * cell, height: H, channels: 3, background: "#888" } }).composite(comps).png().toFile(`${outPrefix}-${s + 1}.png`);
}
