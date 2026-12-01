import sharp from "sharp"; import { readFileSync } from "node:fs"; import { execSync } from "node:child_process";
const K = "storage/orders/ord-e742d43c/chatgpt/kian-chatgpt-v3", [out, ...pages] = process.argv.slice(2);
const rows = [];
for (const p of pages) {
  const info = JSON.parse(readFileSync(`${K}/page-${p}/info.json`)); const b = info.box;
  const orig = execSync(`sqlite3 storage/app.sqlite "select original_path from scenes where id='${info.sceneId}'"`).toString().trim();
  const m = await sharp(orig).metadata(); const pad = Math.round(Math.max(b.width, b.height) * 0.35);
  const r = { left: Math.max(0, b.left - pad), top: Math.max(0, b.top - pad) }; r.width = Math.min(m.width - r.left, b.width + 2 * pad); r.height = Math.min(m.height - r.top, b.height + 2 * pad);
  const a = await sharp(orig).extract(r).resize({ height: 420 }).toBuffer(); const c = await sharp(`${K}/page-${p}/page-final.png`).extract(r).resize({ height: 420 }).toBuffer();
  const w = (await sharp(a).metadata()).width; rows.push({ a, c, w, p });
}
const W = Math.max(...rows.map((r) => r.w)) * 2 + 10;
const comps = []; rows.forEach((r, i) => { comps.push({ input: r.a, left: 0, top: i * 450 + 28 }, { input: r.c, left: r.w + 10, top: i * 450 + 28 }, { input: Buffer.from(`<svg width="300" height="28"><text x="4" y="22" font-size="22" fill="yellow">page ${r.p}</text></svg>`), left: 0, top: i * 450 }); });
await sharp({ create: { width: W, height: rows.length * 450, channels: 3, background: "#000" } }).composite(comps).png().toFile(out);
