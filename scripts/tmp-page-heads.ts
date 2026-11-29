// One-off: every SAM head on chosen story pages, drawn as numbered boxes (review) + boxes as JSON. usage: STORY PAGE...
import "dotenv/config";
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { and, eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { storyPages } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { findHeads } from "../src/pipeline/sidecar";
const [story, ...nums] = process.argv.slice(2) as string[];
const db = await getDb(); const s = await loadSettings(db);
const all: Record<string, unknown> = {};
for (const n of nums) {
  const [p] = await db.select().from(storyPages).where(and(eq(storyPages.storyId, story!), eq(storyPages.number, Number(n))));
  const png = await sharp(p!.imagePath).removeAlpha().png().toBuffer();
  const { width: W = 0 } = await sharp(png).metadata();
  const r = await findHeads({ ...s.masking, headGrowPct: 0 }, png);
  all[n] = { path: p!.imagePath, heads: r.heads.map((h) => h.box) };
  const k = 1400 / W;
  const svg = `<svg width="1400" height="1400">${r.heads.map((h, i) => { const [x0, y0, x1, y1] = h.box.map((v) => v * k) as number[]; return `<rect x="${x0}" y="${y0}" width="${x1! - x0!}" height="${y1! - y0!}" fill="none" stroke="#ff00aa" stroke-width="3"/><rect x="${x0}" y="${y0! - 34}" width="44" height="34" fill="#ff00aa"/><text x="${x0! + 6}" y="${y0! - 8}" font-size="28" font-family="Arial" fill="white">${i}</text>`; }).join("")}</svg>`;
  await sharp(png).resize(1400, 1400).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 82 }).toFile(`out/jordan/heads-p${n}.jpg`);
  console.log(n, r.heads.length, "heads");
}
await writeFile("out/jordan/heads.json", JSON.stringify(all, null, 1));
process.exit(0);
