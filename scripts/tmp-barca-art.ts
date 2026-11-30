// One-off: repaint the academy's kits / sign as Barcelona in the "World Cup Dream · Barcelona" base pictures.
// Each region: crop from the current page -> model -> scale down to the crop (never up) -> mask = where the model
// really changed the picture (blurred colour difference, filled and feathered) -> composite. Pixels outside the
// union of those masks stay byte-identical (checked). Writes candidates to out/barca/; installs nothing.
// usage: tmp-barca-art.ts PAGE [REDO_REGIONS e.g. 0,2]  (other regions reuse their saved model.png when there is one)
import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import sharp from "sharp";
import { snapBox } from "../src/pipeline/crop";
import { generateImage, imagePart, makeClient } from "../src/pipeline/genai";
import { loadSettings } from "../src/settings/load";

const KIT =
  "Repaint ONLY the green football shirts in this picture as FC Barcelona home shirts: vertical stripes of deep blue and garnet (claret red), the real FC Barcelona crest on the wearer's left chest, the Spotify logo with the word \"Spotify\" as the chest sponsor, a matching dark collar and sleeve cuffs. A shirt seen from behind shows only the stripes. Keep each shirt's exact shape, folds, creases, lighting and shading, and the same soft painted illustration style and level of detail as the rest of the picture. Do not change anything else: faces, hair, skin, hands, shorts, socks, shoes, other clothes, grass, sky, objects, framing and composition all stay exactly as they are. Do not add, move or crop anything.";
const KIT_SMALL =
  "In the distance there are a few small children playing football in green shirts. Change ONLY the colour of those small green shirts to FC Barcelona home stripes (deep blue and garnet). Keep every child the same size, pose and position, keep them small and softly painted, and keep the grass, trees, fence, sky and every other part of the picture exactly as it is. Do not add, enlarge, move or redraw any person or object.";
const KIT_WHOLE = KIT + " Repaint the WHOLE shirt, every part of it down to its bottom hem, so no green is left anywhere on the shirt; the old green sponsor writing must be gone completely.";
const BOARD =
  "This is a football substitution board held up by an official. Its green LED digits read 26. Change the green LED digits so they show only the single number 1, in exactly the same green segmented LED style and brightness, centred in the green display area. The rest of the display must be a smooth, even dark background with no trace or shadow of the old digits. Keep the red digits, the board's frame, the hands, the background and everything else exactly as they are. Do not add, move or crop anything.";
const SIGN =
  "Repaint ONLY the big green club sign on the wall: make the sign deep blue (FC Barcelona blue) with a thin garnet border, replace the old club crest with the real FC Barcelona crest painted at the same place and size, remove the Arabic words completely, and write \"BARCELONA ACADEMY\" in clean white capital letters on two lines in the right-hand part of the sign, below the crest, fully visible and not hidden behind the man's head. Keep the sign's exact shape, frame, perspective and lighting, and the same painted illustration style. Do not change anything else: the man, his face, head, beard, yellow shirt and hands, the wall, plants, field, sky and everything else stay exactly as they are. Do not add, move or crop anything.";

type R = { box: [number, number, number, number]; prompt: string };
const PAGES: Record<number, R[]> = {
  13: [
    { box: [0, 0, 1810, 1910], prompt: SIGN },
    { box: [2010, 2290, 1270, 1700], prompt: KIT },
    { box: [1750, 1250, 900, 750], prompt: KIT_SMALL },
  ],
  15: [
    { box: [1700, 1365, 1850, 1775], prompt: KIT_WHOLE },
    { box: [0, 1130, 1910, 990], prompt: KIT },
    { box: [2935, 1160, 1161, 750], prompt: KIT },
    { box: [0, 1080, 1960, 480], prompt: KIT_SMALL },
  ],
  17: [
    { box: [1300, 1640, 2250, 2456], prompt: KIT },
    { box: [0, 1260, 1540, 990], prompt: KIT },
  ],
  19: [
    { box: [990, 1230, 1060, 810], prompt: KIT },
    { box: [2250, 3000, 960, 1092], prompt: KIT },
  ],
  61: [{ box: [240, 0, 720, 640], prompt: BOARD }],
  21: [
    { box: [580, 510, 1330, 920], prompt: KIT },
    { box: [2460, 680, 610, 620], prompt: KIT },
    { box: [900, 2560, 900, 760], prompt: KIT_WHOLE },
    { box: [2250, 2650, 1250, 700], prompt: KIT_WHOLE },
  ],
};

const page = Number(process.argv[2]);
const redo = new Set((process.argv[3] ?? "").split(",").filter(Boolean).map(Number));
const regions = PAGES[page];
if (!regions) throw new Error(`no regions for page ${page}`);
const src = `storage/stories/world-cup-dream-barcelona-bb098a/pages/p${String(page).padStart(3, "0")}.png`;
const outDir = `out/barca/p${page}`;
await mkdir(outDir, { recursive: true });

const s = await loadSettings();
const client = makeClient(s);
const model = s.models.sceneEdit;
const original = await sharp(src).png().toBuffer();
const { width: W = 0, height: H = 0 } = await sharp(original).metadata();
const running = await sharp(original).removeAlpha().raw().toBuffer();
const union = Buffer.alloc(W * H);
const report: unknown[] = [];

for (const [i, r] of regions.entries()) {
  const [x, y, w, h] = r.box;
  const c = snapBox({ left: x, top: y, width: Math.min(w, W - x), height: Math.min(h, H - y) }, W, H, 0);
  const box = { left: c.left, top: c.top, width: c.width, height: c.height };
  const crop = await sharp(running, { raw: { width: W, height: H, channels: 3 } }).extract(box).png().toBuffer();
  const big = Math.max(box.width, box.height);
  const size = big > 2048 ? "4K" : big > 1024 ? "2K" : "1K";
  const saved = `${outDir}/r${i}/model.png`;
  const gen = !redo.has(i) && existsSync(saved)
    ? { png: readFileSync(saved), ...(await sharp(saved).metadata().then((m) => ({ width: m.width!, height: m.height! }))), costUsd: 0, usage: null, ms: 0 }
    : await generateImage(client, s, { model, parts: [imagePart(crop), { text: r.prompt }], size, aspectRatio: c.ratio });
  if (gen.width < box.width || gen.height < box.height) throw new Error(`region ${i}: output ${gen.width}x${gen.height} smaller than crop ${box.width}x${box.height}`);
  const fitted = await sharp(gen.png).resize(box.width, box.height, { fit: "fill", kernel: "lanczos3" }).removeAlpha().raw().toBuffer();
  const orig = await sharp(crop).removeAlpha().raw().toBuffer();

  // Change mask: blurred colour difference -> threshold -> fill (blur + threshold) -> feather.
  const n = box.width * box.height;
  const blurA = await sharp(orig, { raw: { width: box.width, height: box.height, channels: 3 } }).blur(1.5).raw().toBuffer();
  const blurB = await sharp(fitted, { raw: { width: box.width, height: box.height, channels: 3 } }).blur(1.5).raw().toBuffer();
  const hard = Buffer.alloc(n);
  for (let p = 0; p < n; p++) {
    const d = Math.max(Math.abs(blurA[p * 3]! - blurB[p * 3]!), Math.abs(blurA[p * 3 + 1]! - blurB[p * 3 + 1]!), Math.abs(blurA[p * 3 + 2]! - blurB[p * 3 + 2]!));
    hard[p] = d > 25 ? 255 : 0;
  }
  const sigma = Math.max(4, big / 250);
  const filled = await sharp(hard, { raw: { width: box.width, height: box.height, channels: 1 } }).blur(sigma).extractChannel(0).raw().toBuffer();
  for (let p = 0; p < n; p++) filled[p] = filled[p]! > 90 ? 255 : 0;
  // Fill holes: anything unchanged that the border cannot reach (a patch inside a repainted shirt) is repainted too.
  const seen = new Uint8Array(n), stack: number[] = [];
  const bw = box.width, bh = box.height;
  for (let xx = 0; xx < bw; xx++) stack.push(xx, (bh - 1) * bw + xx);
  for (let yy = 0; yy < bh; yy++) stack.push(yy * bw, yy * bw + bw - 1);
  while (stack.length) {
    const p = stack.pop()!;
    if (seen[p] || filled[p]) continue;
    seen[p] = 1;
    const xx = p % bw;
    if (xx > 0) stack.push(p - 1);
    if (xx < bw - 1) stack.push(p + 1);
    if (p >= bw) stack.push(p - bw);
    if (p < n - bw) stack.push(p + bw);
  }
  for (let p = 0; p < n; p++) if (!seen[p]) filled[p] = 255;
  const alpha = await sharp(filled, { raw: { width: box.width, height: box.height, channels: 1 } }).blur(2).extractChannel(0).raw().toBuffer();

  const comp = Buffer.from(orig);
  for (let p = 0; p < n; p++) {
    const a = alpha[p]! / 255;
    if (a === 0) continue;
    for (let k = 0; k < 3; k++) comp[p * 3 + k] = Math.round(orig[p * 3 + k]! * (1 - a) + fitted[p * 3 + k]! * a);
    union[(box.top + Math.floor(p / box.width)) * W + box.left + (p % box.width)] = 255;
  }
  for (let row = 0; row < box.height; row++) comp.copy(running, ((box.top + row) * W + box.left) * 3, row * box.width * 3, (row + 1) * box.width * 3);

  const d = `${outDir}/r${i}`;
  await mkdir(d, { recursive: true });
  const raw3 = (b: Buffer) => sharp(b, { raw: { width: box.width, height: box.height, channels: 3 } }).png();
  await writeFile(`${d}/crop.png`, crop);
  await writeFile(`${d}/model.png`, gen.png);
  await sharp(alpha, { raw: { width: box.width, height: box.height, channels: 1 } }).png().toFile(`${d}/mask.png`);
  await raw3(comp).toFile(`${d}/composite.png`);
  const rep = { page, region: i, box, ratio: c.ratio, model, size, output: [gen.width, gen.height], costUsd: gen.costUsd, usage: gen.usage, ms: gen.ms, prompt: r.prompt, settingsVersion: (s as { version?: number }).version ?? null };
  await writeFile(`${d}/report.json`, JSON.stringify(rep, null, 2));
  report.push(rep);
  console.log(`p${page} r${i}: ${box.width}x${box.height} ${c.ratio} ${size} -> ${gen.width}x${gen.height} $${gen.costUsd.toFixed(3)} ${(gen.ms / 1000).toFixed(0)}s`);
}

// Outside every mask the page must be byte-identical to the original.
const o = await sharp(original).removeAlpha().raw().toBuffer();
let diff = 0;
for (let p = 0; p < W * H; p++) if (!union[p]) for (let k = 0; k < 3; k++) if (o[p * 3 + k] !== running[p * 3 + k]) diff++;
if (diff) throw new Error(`pixels changed outside the masks: ${diff}`);
await sharp(running, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(`${outDir}/page.png`);
await writeFile(`${outDir}/report.json`, JSON.stringify(report, null, 2));
console.log(`p${page}: outside-mask identical; ${outDir}/page.png`);
process.exit(0);
