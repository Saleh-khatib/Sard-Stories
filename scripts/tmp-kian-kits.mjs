// One-off: ChatGPT kits for the flagged zones of an order: a square crop (at most 1024 px, so the answer is only ever
// scaled down) round the hero's head and all of the old hair, the child's sheet, and where the crop sits on the page.
// Usage: node scripts/tmp-kian-kits.mjs <kitsDir> <sheetPng> <page:instanceId:scale>...
import sharp from "sharp";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, sheet, ...rows] = process.argv.slice(2);
const q = (sql) => execFileSync("sqlite3", ["storage/app.sqlite", sql]).toString().trim();
for (const row of rows) {
  const [page, inst, scaleS] = row.split(":");
  const scale = Number(scaleS ?? 1.9);
  const [maskPath, sceneId] = q(`select mask_path, scene_id from instances where id='${inst}'`).split("|");
  const pagePath = q(`select original_path from scenes where id='${sceneId}'`);
  const { data, info } = await sharp(maskPath).greyscale().raw().toBuffer({ resolveWithObject: true });
  let x0 = info.width, y0 = info.height, x1 = 0, y1 = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[y * info.width + x] > 127) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const meta = await sharp(pagePath).metadata();
  const side = Math.round(Math.min(1024, meta.width, meta.height, Math.max(512, Math.max(x1 - x0, y1 - y0) * scale)));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const left = Math.round(Math.min(Math.max(0, cx - side / 2), meta.width - side));
  const top = Math.round(Math.min(Math.max(0, cy - side / 2), meta.height - side));
  const out = join(dir, `page-${page}`);
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  await sharp(pagePath).extract({ left, top, width: side, height: side }).png().toFile(join(out, "1-page-crop.png"));
  copyFileSync(sheet, join(out, "2-kian-sheet.png"));
  writeFileSync(join(out, "info.json"), JSON.stringify({ page: Number(page), instanceId: inst, sceneId, pagePath, maskPath, box: { left, top, width: side, height: side }, maskBox: { x0, y0, x1, y1 } }, null, 1));
  console.log(page, inst, `${meta.width}px page, crop ${side}px at ${left},${top}`);
}
