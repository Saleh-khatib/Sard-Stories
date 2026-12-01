// One-off: for each flagged page of an order, the page with each zone of one cast tag before (red) and grown (green), as one sheet.
import sharp, { type OverlayOptions } from "sharp";
import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { openDb } from "../src/db/client";
import { instances, scenes, sceneResults } from "../src/db/schema";
import { growHairMask } from "../src/pipeline/hairmask";
import { loadSettings } from "../src/settings/load";
const [orderId, slot, out] = process.argv.slice(2) as [string, string, string];
const { db } = openDb();
const s = (await loadSettings(db)).masking;
const res = await db.select().from(sceneResults).where(and(eq(sceneResults.orderId, orderId), eq(sceneResults.status, "flagged")));
const T = 400, lab = 30, cols = 6;
const tiles: Buffer[] = [];
for (const sid of [...new Set(res.map((x) => x.sceneId))].sort((a, b) => Number(a.split("-p").at(-1)) - Number(b.split("-p").at(-1)))) {
  const [scene] = await db.select().from(scenes).where(eq(scenes.id, sid));
  const rows = await db.select().from(instances).where(eq(instances.sceneId, sid));
  const { width: w, height: h } = await sharp(scene!.originalPath).metadata();
  const layers: OverlayOptions[] = [];
  const tint = async (m: Buffer, c: number[], a: number) => {
    const d = await sharp(m).resize(w!, h!).extractChannel(0).raw().toBuffer();
    const rgba = Buffer.alloc(d.length * 4);
    for (let i = 0; i < d.length; i++) if (d[i]! > 127) { rgba[i * 4] = c[0]!; rgba[i * 4 + 1] = c[1]!; rgba[i * 4 + 2] = c[2]!; rgba[i * 4 + 3] = a; }
    return { input: rgba, raw: { width: w!, height: h!, channels: 4 as const } };
  };
  for (const r of rows.filter((x) => x.slotKey === slot && x.kind === "character")) {
    const mask = await readFile(r.maskPath);
    const grown = await growHairMask(mask, await Promise.all(rows.filter((o) => o.id !== r.id).map((o) => readFile(o.maskPath))), s, await readFile(scene!.originalPath));
    if (grown) layers.push(await tint(grown, [60, 220, 90], 110));
    layers.push(await tint(mask, [255, 50, 50], 110));
  }
  const img = await sharp(await sharp(scene!.originalPath).composite(layers).png().toBuffer()).resize(T, T, { fit: "contain" }).png().toBuffer();
  const label = Buffer.from(`<svg width="${T}" height="${lab}"><rect width="100%" height="100%" fill="#333"/><text x="8" y="21" font-size="18" font-family="Helvetica" fill="white">p${sid.split("-p").at(-1)}</text></svg>`);
  tiles.push(await sharp({ create: { width: T, height: T + lab, channels: 3, background: "#222" } }).composite([{ input: label, top: 0, left: 0 }, { input: img, top: lab, left: 0 }]).png().toBuffer());
}
const n = Math.ceil(tiles.length / cols);
await sharp({ create: { width: cols * (T + 4), height: n * (T + lab + 4), channels: 3, background: "#111" } })
  .composite(tiles.map((t, i) => ({ input: t, left: (i % cols) * (T + 4), top: Math.floor(i / cols) * (T + lab + 4) }))).png().toFile(out);
console.log(tiles.length, out);
process.exit(0);
