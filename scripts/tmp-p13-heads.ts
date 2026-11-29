// One-off: get tight SAM head outlines (no growth) for a page and save each with the zone it overlaps most.
// usage: PAGE OUTDIR mask...
import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import { M1SettingsSchema } from "../src/settings/schema";
import { findHeads } from "../src/pipeline/sidecar";
const [page, outDir, ...masks] = process.argv.slice(2) as [string, string, ...string[]];
await mkdir(outDir, { recursive: true });
const s = { ...M1SettingsSchema.parse({}).masking, headGrowPct: 0 };
const png = await sharp(page).removeAlpha().png().toBuffer();
const r = await findHeads(s, png);
const zones = await Promise.all(masks.map((m) => sharp(m).extractChannel(0).raw().toBuffer()));
for (const [k, h] of r.heads.entries()) {
  const hits = zones.map((z) => { let n = 0; for (let i = 0; i < z.length; i++) if (z[i]! > 127 && h.mask[i]) n++; return n; });
  const best = Math.max(...hits) > 0 ? hits.indexOf(Math.max(...hits)) : -1;
  console.log(`head ${k} box ${h.box} best zone ${best} hits ${hits}`);
  await sharp(Buffer.from(h.mask.map((v) => v * 255)), { raw: { width: r.width, height: r.height, channels: 1 } }).png().toFile(`${outDir}/head-${k}-zone${best}.png`);
}
