// One-off: draw text/picture spreads side by side (current vs proposed). args: OUT PAGES_DIR then JSON on stdin.
import sharp from "sharp";
import { readFileSync } from "node:fs";
const [out, dir] = process.argv.slice(2);
const spec = JSON.parse(readFileSync(0, "utf8"));
const T = 330, P = 220, ROW = 236, G = 14, COLW = T + P + 10, H0 = 50;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const wrap = (s, n) => { const w = s.split(" "); const l = []; let c = ""; for (const x of w) { if ((c + " " + x).trim().length > n) { l.push(c); c = x; } else c = (c + " " + x).trim(); } if (c) l.push(c); return l; };
const comps = [];
for (const [ci, col] of spec.cols.entries()) {
  const x0 = G + ci * (COLW + 40);
  comps.push({ input: Buffer.from(`<svg width="${COLW}" height="40"><text x="0" y="30" font-family="Helvetica" font-size="26" font-weight="bold">${esc(col.title)}</text></svg>`), left: x0, top: 6 });
  for (const [ri, row] of col.rows.entries()) {
    const y = H0 + ri * ROW;
    const lines = wrap(row.text, 30).slice(0, 7);
    const bg = row.ok === false ? "#fde2e2" : row.ok ? "#e3f5e6" : "#f2f2f2";
    comps.push({ input: Buffer.from(`<svg width="${T}" height="${P}"><rect width="${T}" height="${P}" fill="${bg}" rx="8"/><text x="10" y="24" font-family="Helvetica" font-size="15" font-weight="bold">p.${row.tp}</text>${lines.map((l, k) => `<text x="10" y="${50 + k * 22}" font-family="Georgia" font-size="17">${esc(l)}</text>`).join("")}</svg>`), left: x0, top: y });
    comps.push({ input: await sharp(`${dir}/p0${row.pic}.png`).resize(P, P).toBuffer(), left: x0 + T + 10, top: y });
    comps.push({ input: Buffer.from(`<svg width="${P}" height="26"><rect width="70" height="26" fill="#000" opacity="0.6"/><text x="6" y="19" font-family="Helvetica" font-size="15" fill="#fff">pic ${row.pic}</text></svg>`), left: x0 + T + 10, top: y });
  }
}
const rows = Math.max(...spec.cols.map((c) => c.rows.length));
await sharp({ create: { width: G + spec.cols.length * (COLW + 40), height: H0 + rows * ROW, channels: 3, background: "#fff" } }).composite(comps).jpeg({ quality: 82 }).toFile(out);
