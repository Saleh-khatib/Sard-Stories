// One-off: show each page's number zones (current order page) with the zone outlined, for review.
import sharp from "sharp";
import { execSync } from "node:child_process";
const [order, out, ...pages] = process.argv.slice(2);
const q = (s: string) => execSync(`sqlite3 -separator '|' storage/app.sqlite "${s}"`).toString().trim().split("\n").filter(Boolean).map((l) => l.split("|"));
const tiles: Buffer[] = [];
for (const p of pages) {
  const sid = `world-cup-dream-barcelona-bb098a-v2-p${p}`;
  const path = q(`select path from scene_results where order_id='${order}' and scene_id='${sid}' and status='done' order by id desc limit 1`)[0]?.[0];
  for (const [id, mp] of q(`select id, mask_path from instances where scene_id='${sid}' and kind='art_text' and new_words_template glob '[0-9]*'`)) {
    const { data, info } = await sharp(mp!).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
    let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0;
    for (let i = 0; i < data.length; i++) if (data[i]! > 127) { const x = i % info.width, y = (i / info.width) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.6);
    const box = { left: Math.max(0, x0 - pad), top: Math.max(0, y0 - pad), width: 0, height: 0 };
    box.width = Math.min(info.width - box.left, x1 - x0 + 2 * pad); box.height = Math.min(info.height - box.top, y1 - y0 + 2 * pad);
    const edge = await sharp(mp!).extract(box).extractChannel(0).convolve({ width: 3, height: 3, kernel: [-1, -1, -1, -1, 8, -1, -1, -1, -1] }).threshold(60).toBuffer();
    const cyan = await sharp({ create: { width: box.width, height: box.height, channels: 3, background: "#00e5ff" } }).joinChannel(edge).png().toBuffer();
    const t = await sharp(await sharp(path!).extract(box).composite([{ input: cyan }]).png().toBuffer()).resize({ height: 360 }).png().toBuffer();
    const tw = (await sharp(t).metadata()).width!;
    const lbl = Buffer.from(`<svg width="${tw}" height="28"><rect width="${tw}" height="28" fill="black"/><text x="6" y="20" font-size="14" fill="white" font-family="Helvetica">p${p} ${id} box ${x1 - x0}x${y1 - y0}</text></svg>`);
    tiles.push(await sharp(t).composite([{ input: lbl, left: 0, top: 0 }]).png().toBuffer());
  }
}
const ws = await Promise.all(tiles.map(async (t) => (await sharp(t).metadata()).width!));
const cols = 4, rows = Math.ceil(tiles.length / cols), cw = Math.max(...ws) + 10;
await sharp({ create: { width: cw * cols, height: rows * 370, channels: 3, background: "#fff" } }).composite(tiles.map((t, i) => ({ input: t, left: (i % cols) * cw, top: Math.floor(i / cols) * 370 }))).png().toFile(out!);
console.log(out, tiles.length);
process.exit(0);
