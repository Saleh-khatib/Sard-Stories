// One-off: grows each long-haired zone of one order page and writes the page with old (red) and grown (green) zones.
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { openDb } from "../src/db/client";
import { instances, scenes } from "../src/db/schema";
import { growHairMask } from "../src/pipeline/hairmask";
import { loadSettings } from "../src/settings/load";
const [sceneId, slot, out] = process.argv.slice(2) as [string, string, string];
const { db } = openDb();
const s = (await loadSettings(db)).masking;
const [scene] = await db.select().from(scenes).where(eq(scenes.id, sceneId));
const rows = await db.select().from(instances).where(eq(instances.sceneId, sceneId));
const r = rows.find((x) => x.slotKey === slot && x.kind === "character")!;
const grown = (await growHairMask(await readFile(r.maskPath), await Promise.all(rows.filter((o) => o.id !== r.id).map((o) => readFile(o.maskPath))), s, await readFile(scene!.originalPath)))!;
const meta = await sharp(scene!.originalPath).metadata();
const tint = async (m: Buffer, c: [number, number, number]) => {
  const d = await sharp(m).extractChannel(0).raw().toBuffer();
  const rgba = Buffer.alloc(d.length * 4);
  for (let i = 0; i < d.length; i++) if (d[i]! > 127) { rgba[i*4]=c[0]; rgba[i*4+1]=c[1]; rgba[i*4+2]=c[2]; rgba[i*4+3]=90; }
  return { input: rgba, raw: { width: meta.width!, height: meta.height!, channels: 4 as const } };
};
await sharp(scene!.originalPath).composite([await tint(grown, [60, 220, 90]), await tint(await readFile(r.maskPath), [255, 60, 60])]).png().toBuffer().then((b) => sharp(b).resize(1000).png().toFile(out));
process.exit(0);
