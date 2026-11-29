// One-off: crop the biggest head (SAM sidecar) out of each reference photo, padded, for face references.
import "dotenv/config";
import { mkdir } from "node:fs/promises";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
import { findHeads } from "../src/pipeline/sidecar";
const D = "storage/refs/players", OUT = `${D}/faces`;
const files: Record<string, string[]> = { mousa: ["Musa_Al-Taamari_2023.jpg", "Musa_Al-Taamari_2.jpg", "Musa_Al-Taamari_1.png"], yazan: ["Yazan_Al-Naimat_2.jpg", "Yazan_Al-Naimat_1.jpg"], ali: ["Ali_Olwan.png"] };
await mkdir(OUT, { recursive: true });
const s = await loadSettings(await getDb());
for (const [who, list] of Object.entries(files)) for (const [k, f] of list.entries()) {
  const png = await sharp(`${D}/${f}`).removeAlpha().png().toBuffer();
  const { width: W = 0, height: H = 0 } = await sharp(png).metadata();
  const r = await findHeads({ ...s.masking, headGrowPct: 0 }, png);
  const h = r.heads.sort((a, b) => (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) - (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]))[0];
  if (!h) { console.log(who, f, "no head"); continue; }
  const [x0, y0, x1, y1] = h.box; const pw = (x1 - x0) * 0.35, ph = (y1 - y0) * 0.3;
  const left = Math.max(0, Math.round(x0 - pw)), top = Math.max(0, Math.round(y0 - ph));
  const box = { left, top, width: Math.min(W, Math.round(x1 + pw)) - left, height: Math.min(H, Math.round(y1 + ph)) - top };
  await sharp(png).extract(box).png().toFile(`${OUT}/${who}-${k + 1}.png`);
  console.log(who, f, `${box.width}x${box.height}`);
}
process.exit(0);
