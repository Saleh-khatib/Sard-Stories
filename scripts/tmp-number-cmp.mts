// One-off: before/after sheet of the number zones (before = last page before the change, after = the order's current page).
import sharp from "sharp";
import { execSync } from "node:child_process";
const [order, out, ...pages] = process.argv.slice(2);
const q = (s: string) => execSync(`sqlite3 -separator '|' storage/app.sqlite "${s}"`).toString().trim().split("\n").filter(Boolean).map((l) => l.split("|"));
const tiles: Buffer[] = [];
for (const p of pages) {
  const sid = `world-cup-dream-barcelona-bb098a-v2-p${p}`;
  // before = the last page before the number change, after = what the order uses now
  const before = q(`select path from scene_results where order_id='${order}' and scene_id='${sid}' and status='done' and path not like '%-n7%' order by id desc limit 1`)[0]?.[0];
  const after = q(`select path from scene_results where order_id='${order}' and scene_id='${sid}' and status='done' order by id desc limit 1`)[0]?.[0];
  for (const [mp] of q(`select mask_path from instances where scene_id='${sid}' and kind='art_text' and new_words_template glob '[0-9]*'`)) {
    const { data, info } = await sharp(mp!).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
    let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0;
    for (let i = 0; i < data.length; i++) if (data[i]! > 127) { const x = i % info.width, y = (i / info.width) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.35);
    const l = Math.max(0, x0 - pad), t = Math.max(0, y0 - pad);
    const box = { left: l, top: t, width: Math.min(info.width - l, x1 - x0 + 2 * pad), height: Math.min(info.height - t, y1 - y0 + 2 * pad) };
    const c = async (f: string) => sharp(await sharp(f).extract(box).png().toBuffer()).resize({ height: 420 }).png().toBuffer();
    const [a, b] = [await c(before!), await c(after!)];
    const w = (await sharp(a).metadata()).width!;
    tiles.push(await sharp({ create: { width: w * 2 + 12, height: 420, channels: 3, background: "#fff" } }).composite([{ input: a, left: 0, top: 0 }, { input: b, left: w + 12, top: 0 }]).png().toBuffer());
  }
}
const ws = await Promise.all(tiles.map(async (t) => (await sharp(t).metadata()).width!));
const cols = 2, cw = Math.max(...ws) + 24, rows = Math.ceil(tiles.length / cols);
await sharp({ create: { width: cw * cols, height: rows * 440, channels: 3, background: "#ddd" } }).composite(tiles.map((t, i) => ({ input: t, left: (i % cols) * cw, top: Math.floor(i / cols) * 440 }))).png().toFile(out!);
console.log(out);
process.exit(0);
