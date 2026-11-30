// One-off: put larger (Real-ESRGAN second pass) pictures into a published story version for pages with no characters,
// so the book prints at 300+ DPI. Keeps each old picture as <name>.before-dpi.png and backs up the DB first.
// Scales each text box on those pages by the same factor (text sizes are in points and stay as they are).
// usage: tmp-dpi-swap.ts STORY_ID VERSION NEW_DIR PAGE_NUMBERS(comma-separated)
import "dotenv/config";
import { execSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { scenes, storyVersions } from "../src/db/schema";
import { SnapshotSchema, type Snapshot } from "../src/stories/schema";

const [storyId, ver, newDir, list] = process.argv.slice(2) as [string, string, string, string];
const n = Number(ver);
const nums = list.split(",").map(Number);
const db = await getDb();
const [row] = await db.select().from(storyVersions).where(and(eq(storyVersions.storyId, storyId), eq(storyVersions.number, n), eq(storyVersions.kind, "published"))).limit(1);
if (!row) throw new Error(`v${n} not found`);
// Edit the stored JSON as it is (parsing only checks it), so no stored field is lost on save.
SnapshotSchema.parse(row.snapshot);
const snap = structuredClone(row.snapshot) as Snapshot;

// Check everything before changing anything.
const plan = [];
for (const num of nums) {
  const p = snap.pages.find((x) => x.number === num);
  if (!p) throw new Error(`page ${num} not in v${n}`);
  if (!p.noCharacters || snap.zones.some((z) => z.pageId === p.id)) throw new Error(`page ${num} has characters or zones`);
  const file = join(row.assetsDir, p.image);
  const src = join(newDir, basename(p.image));
  if (!existsSync(src)) throw new Error(`page ${num}: missing ${src}`);
  const m = await sharp(src).metadata();
  const k = m.width! / p.width;
  if (Math.abs(m.height! / p.height - k) > 0.002) throw new Error(`page ${num}: proportions changed`);
  if (k <= 1) throw new Error(`page ${num}: not larger (${m.width} vs ${p.width})`);
  if (m.format !== "png") throw new Error(`page ${num}: not PNG`);
  plan.push({ p, file, src, k, w: m.width!, h: m.height! });
}

execSync(`sqlite3 storage/app.sqlite ".backup storage/app.sqlite.before-dpi.bak"`);
for (const { p, file, src, k, w, h } of plan) {
  const bak = file.replace(/\.png$/, ".before-dpi.png");
  if (!existsSync(bak)) await copyFile(file, bak);
  await copyFile(src, file);
  for (const t of snap.texts.filter((t) => t.pageId === p.id && t.box)) {
    const b = t.box!;
    t.box = { x: Math.round(b.x * k), y: Math.round(b.y * k), w: Math.round(b.w * k), h: Math.round(b.h * k) };
  }
  console.log(`p${p.number}: ${p.width} -> ${w} (x${k.toFixed(3)})`);
  p.width = w;
  p.height = h;
  await db.update(scenes).set({ width: w, height: h }).where(and(eq(scenes.id, `${storyId}-v${n}-p${p.number}`), eq(scenes.originalPath, file)));
}
await db.update(storyVersions).set({ snapshot: snap }).where(eq(storyVersions.id, row.id));
console.log("done; DB backup storage/app.sqlite.before-dpi.bak");
process.exit(0);
