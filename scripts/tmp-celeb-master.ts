// One-off: repaint page 47's two adult players as Lionel Messi / Cristiano Ronaldo in the story's master art.
// Each head: SAM outline (sidecar) grown by GROW px -> mask; crop at a supported ratio; Pro image model by name;
// composited through the feathered mask (pixels outside the masks unchanged). Writes candidates + report to OUT.
// usage: tsx scripts/tmp-celeb-master.ts masks|generate [N]
import "dotenv/config";
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
import { findHeads } from "../src/pipeline/sidecar";
import { cropInstance } from "../src/pipeline/crop";
import { chooseOutputSize } from "../src/pipeline/size";
import { composite } from "../src/pipeline/composite";
import { generateImage, imagePart, makeClient } from "../src/pipeline/genai";
const [mode = "masks", nS = "2", only = "", padS = "", tag = ""] = process.argv.slice(2);
const OUT = "out/celeb-test/master", PAGE = "storage/stories/world-cup-dream-68e198/pages-x4/p7381bc8b.png", GROW = 36, MODEL = "gemini-3-pro-image";
const people = [
  { key: "messi", name: "Lionel Messi", team: "Argentina (light blue and white stripes, number 10)", panel: { left: 2176, top: 0, width: 1270, height: 1180 }, point: [2743, 363] },
  { key: "ronaldo", name: "Cristiano Ronaldo", team: "Portugal (red and green, number 7, captain's armband)", panel: { left: 907, top: 1949, width: 1270, height: 1224 }, point: [1519, 2289] },
];
const db = await getDb();
const s = await loadSettings(db);
const page = await sharp(PAGE).png().toBuffer();
const { width: W = 0, height: H = 0 } = await sharp(page).metadata();
const masks: Record<string, Buffer> = {};
for (const p of people) {
  const crop = await sharp(page).extract(p.panel).removeAlpha().png().toBuffer();
  const r = await findHeads({ ...s.masking, headGrowPct: 0 }, crop);
  const [px, py] = [p.point[0]! - p.panel.left, p.point[1]! - p.panel.top];
  const h = r.heads.find((x) => px >= x.box[0] && px <= x.box[2] && py >= x.box[1] && py <= x.box[3]);
  console.log(p.key, `${r.heads.length} heads:`, r.heads.map((x) => x.box.join(",")).join(" | "));
  if (!h) throw new Error(`no head at ${p.key}'s point`);
  // The head box is right but its outline is not (it covers the chest), so the zone is an oval over the box, grown by GROW px.
  const [x0, y0, x1, y1] = h.box.map((v, i) => v + (i % 2 ? p.panel.top : p.panel.left)) as [number, number, number, number];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2 + GROW, ry = (y1 - y0) / 2 + GROW;
  const zone = Buffer.alloc(W * H);
  for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(H, Math.ceil(cy + ry)); y++) for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(W, Math.ceil(cx + rx)); x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) zone[y * W + x] = 255;
  masks[p.key] = await sharp(zone, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
  await writeFile(`${OUT}/${p.key}-mask.png`, masks[p.key]!);
}
// Review: masks tinted over the page around each panel.
for (const p of people) {
  const m = await sharp(masks[p.key]!).extract(p.panel).extractChannel(0).raw().toBuffer();
  const base = await sharp(page).extract(p.panel).removeAlpha().raw().toBuffer();
  for (let i = 0; i < m.length; i++) if (m[i]) { base[i * 3] = Math.round(base[i * 3]! * 0.5 + 127); base[i * 3 + 1] = Math.round(base[i * 3 + 1]! * 0.5); base[i * 3 + 2] = Math.round(base[i * 3 + 2]! * 0.5 + 60); }
  await sharp(base, { raw: { width: p.panel.width, height: p.panel.height, channels: 3 } }).resize(700).jpeg().toFile(`${OUT}/${p.key}-mask-review.jpg`);
}
if (mode === "masks") process.exit(0);

const client = makeClient(s);
const report: unknown[] = [];
let total = 0;
const n = Number(nS);
await Promise.all(people.filter((p) => !only || p.key === only).flatMap((p) => Array.from({ length: n }, async (_, k) => {
  const box = await cropInstance(page, masks[p.key]!, { paddingPct: padS ? Number(padS) : s.masking.cropPaddingPct, maskThreshold: s.masking.maskThreshold });
  const crop = await sharp(page).extract(box).removeAlpha().png().toBuffer();
  const size = chooseOutputSize(box.width, box.height, s.generation);
  const prompt = `Edit this image, a painted illustration from a children's storybook. The adult footballer playing for ${p.team} should be clearly recognisable as ${p.name}: repaint his face and hair so they match ${p.name}'s real likeness. Keep exactly the same painting style, brushwork, colours and lighting as the illustration, the same head position, angle, size and the direction he is looking, the same body, shirt, pose and background. Change nothing else. Return the whole edited image at the same framing.`;
  try {
    const g = await generateImage(client, s, { model: MODEL, parts: [imagePart(crop), { text: prompt }], size, aspectRatio: box.ratio });
    total += g.costUsd;
    await writeFile(`${OUT}/${p.key}-c${k + 1}${tag}-raw.png`, g.png);
    const c = await composite(page, g.png, masks[p.key]!, box, s, { matchSkin: false });
    if (!c.ok) throw new Error(c.reason);
    await writeFile(`${OUT}/${p.key}-c${k + 1}${tag}-page.png`, c.image);
    await sharp(c.image).extract(p.panel).resize(900).jpeg({ quality: 90 }).toFile(`${OUT}/${p.key}-c${k + 1}${tag}-review.jpg`);
    report.push({ person: p.key, candidate: k + 1, model: MODEL, size, ratio: box.ratio, box, prompt, settingsVersion: (s as { version?: number }).version ?? null, out: `${p.key}-c${k + 1}${tag}-raw.png`, outSize: [g.width, g.height], costUsd: g.costUsd, ms: g.ms, status: "ok" });
    console.log(p.key, k + 1, "ok", box.ratio, size, `$${g.costUsd.toFixed(3)}`);
  } catch (e) {
    report.push({ person: p.key, candidate: k + 1, model: MODEL, status: "error", error: (e as Error).message });
    console.log(p.key, k + 1, "FAILED", (e as Error).message.slice(0, 200));
  }
})));
await writeFile(`${OUT}/report${tag}.json`, JSON.stringify({ page: PAGE, grow: GROW, totalUsd: total, generations: report }, null, 1));
console.log("total $" + total.toFixed(3));
process.exit(0);
