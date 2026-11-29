// One-off: switch a story's draft to the Real-ESRGAN pages (already made for a published version, byte-identical
// sources checked first). New files go in new folders; old files stay. Scales every pixel position of the draft:
// page and scene sizes, text boxes, head boxes, head masks and scene zone masks.
import "dotenv/config";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { headDetections, instances, scenes, storyPages, storyTexts } from "../src/db/schema";
import { resampleMask } from "../src/pipeline/enhance";
const [storyId, version] = process.argv.slice(2) as [string, string];
const db = await getDb();
const src = `storage/stories/${storyId}/versions/v${version}/assets`;
const pagesDir = `storage/stories/${storyId}/pages-x4`, headDir = `storage/stories/${storyId}/masks-x4`;
await mkdir(pagesDir, { recursive: true });
await mkdir(headDir, { recursive: true });
const n = { pages: 0, texts: 0, heads: 0, scenes: 0, zones: 0 };
for (const p of await db.select().from(storyPages).where(eq(storyPages.storyId, storyId))) {
  if (p.imagePath.includes("/pages-x4/")) continue;
  const x4 = join(src, "pages-x4", `p${String(p.number).padStart(3, "0")}.png`);
  const orig = join(src, "pages", `p${String(p.number).padStart(3, "0")}.png`);
  if (!(await readFile(orig)).equals(await readFile(p.imagePath))) throw new Error(`page ${p.number} differs from v${version}`);
  const meta = await sharp(x4).metadata();
  const W = meta.width!, H = meta.height!, k = W / p.width;
  const img = join(pagesDir, basename(p.imagePath));
  await copyFile(x4, img);
  await db.update(storyPages).set({ imagePath: img, width: W, height: H }).where(eq(storyPages.id, p.id));
  n.pages++;
  for (const t of await db.select().from(storyTexts).where(eq(storyTexts.pageId, p.id))) {
    if (!t.box) continue;
    await db.update(storyTexts).set({ box: { x: Math.round(t.box.x * k), y: Math.round(t.box.y * k), w: Math.round(t.box.w * k), h: Math.round(t.box.h * k) } }).where(eq(storyTexts.id, t.id));
    n.texts++;
  }
  for (const h of await db.select().from(headDetections).where(eq(headDetections.pageId, p.id))) {
    const m = join(headDir, basename(h.maskPath));
    await writeFile(m, await resampleMask(await readFile(h.maskPath), W, H));
    await db.update(headDetections).set({ box: h.box.map((v) => Math.round(v * k)) as [number, number, number, number], maskPath: m }).where(eq(headDetections.id, h.id));
    n.heads++;
  }
  for (const s of await db.select().from(scenes).where(eq(scenes.storyPageId, p.id))) {
    if (s.storyVersionId) continue;
    const o = join(dirname(s.originalPath), "original-x4.png");
    await copyFile(x4, o);
    for (const i of await db.select().from(instances).where(eq(instances.sceneId, s.id))) {
      const m = join(dirname(i.maskPath), "..", "masks-x4", basename(i.maskPath)).replace("/masks/../", "/");
      await mkdir(dirname(m), { recursive: true });
      await writeFile(m, await resampleMask(await readFile(i.maskPath), W, H));
      await db.update(instances).set({ maskPath: m }).where(eq(instances.id, i.id));
      n.zones++;
    }
    await db.update(scenes).set({ originalPath: o, width: W, height: H }).where(eq(scenes.id, s.id));
    n.scenes++;
  }
}
console.log(JSON.stringify(n));
process.exit(0);
