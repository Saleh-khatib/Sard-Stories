// One-off: composite saved model outputs without and with the skin-tone match, for a side-by-side check (no model calls).
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { composite } from "../src/pipeline/composite";
import { loadSettings } from "../src/settings/load";
const s = await loadSettings(await getDb());
const [outPng, ...pairs] = process.argv.slice(2) as [string, ...string[]]; // pairs: instanceId:rawPath
const tiles: Buffer[] = [];
for (const p of pairs) {
  const [inst, raw] = p.split("=") as [string, string];
  const [mask, page] = execSync(`sqlite3 storage/app.sqlite "select i.mask_path, s.original_path from instances i join scenes s on s.id=i.scene_id where i.id='${inst}';"`).toString().trim().split("|") as [string, string];
  const box = JSON.parse(execSync(`sqlite3 storage/app.sqlite "select json_extract(inputs,'$.cropBox') from scene_renders where output_path='${raw}' order by id desc limit 1;"`).toString().trim());
  const [orig, model, m] = await Promise.all([readFile(page), readFile(raw), readFile(mask)]);
  for (const matchSkin of [false, true]) {
    const r = await composite(orig, model, m, box, s, { matchSkin });
    if (!r.ok) throw new Error(r.reason);
    if (matchSkin) console.log(inst, JSON.stringify(r.skin));
    tiles.push(await sharp(r.image).extract(box).resize({ height: 700 }).png().toBuffer());
  }
}
const ws = await Promise.all(tiles.map(async (t) => (await sharp(t).metadata()).width!));
let x = 0;
await sharp({ create: { width: ws.reduce((a, w) => a + w + 10, 0), height: 700, channels: 3, background: "#fff" } }).composite(tiles.map((t, i) => { const c = { input: t, left: x, top: 0 }; x += ws[i]! + 10; return c; })).png().toFile(outPng);
process.exit(0);
