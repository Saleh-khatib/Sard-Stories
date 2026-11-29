// One-off: repaint the Jordan players' faces (Mousa Al-Taamari, Yazan Al-Naimat, Ali Olwan) from reference photos and
// fix their shirt numbers in the story's master art (pages 41, 43, 55, 59, 61). Every edit is a masked composite of a
// model output on a crop; masks keep clear of Adam's zones and of each other; numbers must pass an exact OCR read-back.
// usage: tsx scripts/tmp-jordan.ts masks | generate [N] [jobId,jobId...]
import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
import { distanceToZero, invert } from "../src/pipeline/maskops";
import { snapBox } from "../src/pipeline/crop";
import { chooseOutputSize } from "../src/pipeline/size";
import { composite } from "../src/pipeline/composite";
import { fitInline, generateImage, imagePart, makeClient } from "../src/pipeline/genai";
import { readArtText } from "../src/pipeline/ocr";
import { limiter } from "../src/pipeline/studio";

type Rect = [number, number, number, number]; // x0, y0, x1, y1 in page pixels
const OUT = "out/jordan", REFS = "storage/refs/players/faces", PAGES = "storage/stories/world-cup-dream-68e198/pages-x4";
const page = { 41: `${PAGES}/p49ad65ca.before-jordan.png`, 43: `${PAGES}/p2b49687e.before-jordan.png`, 55: `${PAGES}/p0078bd49.before-jordan.png`, 59: `${PAGES}/pb25ce397.before-jordan.png`, 61: `${PAGES}/p311b4b0c.before-jordan.png` } as Record<number, string>;
const adam: Record<number, string[]> = {
  41: ["storage/scenes/world-cup-dream-page-41-438ccc/masks-x4/inst-118f65bc.png", "storage/scenes/world-cup-dream-page-41-438ccc/masks-x4/inst-ee0f3623.png"],
  43: ["storage/scenes/world-cup-dream-page-43-057025/masks-x4/inst-56b56eb2.png", "storage/scenes/world-cup-dream-page-43-057025/masks-x4/inst-4bb94d9f.png"],
  55: [],
  59: ["storage/scenes/world-cup-dream-page-61-45a616/masks-x4/inst-d94e29fb.png", "storage/scenes/world-cup-dream-page-61-45a616/masks-x4/inst-3d9b8d27.png"],
  61: ["storage/scenes/world-cup-dream-page-59-34a4d3/masks-x4/inst-c3f6f3b4.png", "storage/scenes/world-cup-dream-page-59-34a4d3/masks-x4/inst-ddf05da3.png", "storage/scenes/world-cup-dream-page-59-34a4d3/masks-x4/inst-06087495.png"],
};
const person = {
  mousa: { name: "Mousa Al-Taamari", refs: ["mousa-1.png", "mousa-2.png", "mousa-3.png"] },
  yazan: { name: "Yazan Al-Naimat", refs: ["yazan-1.png", "yazan-2.png"] },
  ali: { name: "Ali Olwan", refs: ["ali-1.png"] },
} as const;
type Face = { id: string; kind: "face"; page: number; who: keyof typeof person; head: Rect; panel: Rect };
type Num = { id: string; kind: "number"; page: number; rect: Rect; from: string; to: string; where: string };
const FULL: Rect = [0, 0, 1e9, 1e9]; // clipped to the page
const jobs: (Face | Num)[] = [
  { id: "p41-mousa", kind: "face", page: 41, who: "mousa", head: [644, 631, 1167, 1416], panel: FULL },
  { id: "p41-ali", kind: "face", page: 41, who: "ali", head: [1761, 737, 2227, 1443], panel: FULL },
  { id: "p41-yazan", kind: "face", page: 41, who: "yazan", head: [3099, 561, 3683, 1376], panel: FULL },
  { id: "p41-chest", kind: "number", page: 41, rect: [3380, 1909, 3759, 2273], from: "18", to: "11", where: "on the front of the white shirt" },
  { id: "p41-shorts", kind: "number", page: 41, rect: [3160, 3660, 3400, 3960], from: "18", to: "11", where: "on the dark shorts" },
  { id: "p43-mousa", kind: "face", page: 43, who: "mousa", head: [417, 430, 1609, 1942], panel: FULL },
  { id: "p43-yazan", kind: "face", page: 43, who: "yazan", head: [2322, 622, 3463, 2023], panel: FULL },
  { id: "p43-chest", kind: "number", page: 43, rect: [3366, 2680, 3920, 3130], from: "18", to: "11", where: "on the front of the white shirt (part of the old number may peek out next to the water bottle: remove it, keep the bottle exactly as it is)" },
  { id: "p55-back", kind: "number", page: 55, rect: [1150, 1559, 1700, 2110], from: "10", to: "11", where: "on the back of the white shirt, under the name AL-NAIMAT" },
  { id: "p59-mousa", kind: "face", page: 59, who: "mousa", head: [2887, 159, 3300, 717], panel: [2063, 0, 1e9, 2104] },
  { id: "p61-mousa", kind: "face", page: 61, who: "mousa", head: [2231, 2050, 2737, 2691], panel: [2075, 1725, 1e9, 1e9] },
  { id: "p61-yazan", kind: "face", page: 61, who: "yazan", head: [2720, 1798, 3239, 2471], panel: [2075, 1725, 1e9, 1e9] },
  { id: "p61-ali", kind: "face", page: 61, who: "ali", head: [3335, 1841, 3856, 2574], panel: [2075, 1725, 1e9, 1e9] },
];
// Other heads on the same panels that are not edited but must not be painted over (Adam, team-mates).
// Adam is protected by his own zones (+GAP); only team-mates' heads that are not edited are listed here.
const keepHeads: Record<number, Rect[]> = { 61: [[3453, 2608, 4032, 3345]] };
const GAP = 16;

const [mode = "masks", nS = "2", onlyS = ""] = process.argv.slice(2);
const only = onlyS ? onlyS.split(",") : null;
await mkdir(OUT, { recursive: true });
const db = await getDb();
const s = await loadSettings(db);
const dims: Record<number, [number, number]> = {};
for (const [n, p] of Object.entries(page)) { const m = await sharp(p).metadata(); dims[Number(n)] = [m.width!, m.height!]; }

const binOf = async (p: string) => { const d = await sharp(p).extractChannel(0).raw().toBuffer(); return Uint8Array.from(d, (v) => (v > 127 ? 1 : 0)); };
const ellipse = (r: Rect, grow: number) => { const cx = (r[0] + r[2]) / 2, cy = (r[1] + r[3]) / 2; return { cx, cy, rx: (r[2] - r[0]) / 2 + grow, ry: (r[3] - r[1]) / 2 + grow }; };
const eDist = (e: ReturnType<typeof ellipse>, x: number, y: number) => ((x - e.cx) / e.rx) ** 2 + ((y - e.cy) / e.ry) ** 2;

async function maskFor(job: Face | Num): Promise<Buffer> {
  const [W, H] = dims[job.page]!; const N = W * H;
  const m = new Uint8Array(N);
  const [px0, py0] = job.kind === "face" ? job.panel : FULL;
  const px1 = Math.min(W, (job.kind === "face" ? job.panel : FULL)[2]), py1 = Math.min(H, (job.kind === "face" ? job.panel : FULL)[3]);
  if (job.kind === "number") {
    for (let y = job.rect[1]; y < job.rect[3]; y++) for (let x = job.rect[0]; x < job.rect[2]; x++) m[y * W + x] = 1;
  } else {
    const grow = Math.round((job.head[2] - job.head[0]) * 0.08);
    const me = ellipse(job.head, grow);
    // Pixels nearer (in ellipse terms) to another edited or kept head on the page belong to that head.
    const others = [...jobs.filter((j): j is Face => j.kind === "face" && j.page === job.page && j.id !== job.id).map((j) => ellipse(j.head, 0)), ...(keepHeads[job.page] ?? []).map((r) => ellipse(r, 0))];
    const meTight = ellipse(job.head, 0);
    for (let y = Math.max(py0, Math.floor(me.cy - me.ry)); y < Math.min(py1, Math.ceil(me.cy + me.ry)); y++)
      for (let x = Math.max(px0, Math.floor(me.cx - me.rx)); x < Math.min(px1, Math.ceil(me.cx + me.rx)); x++) {
        if (eDist(me, x, y) > 1) continue;
        const mine = eDist(meTight, x, y);
        if (others.some((o) => eDist(o, x, y) < mine)) continue;
        m[y * W + x] = 1;
      }
  }
  // Keep GAP px clear of Adam's zones.
  for (const a of adam[job.page] ?? []) {
    const z = await binOf(a);
    if (z.length !== N) throw new Error(`${a} is not ${W}x${H}`);
    const d = distanceToZero(invert(z), W, H);
    for (let i = 0; i < N; i++) if (d[i]! <= GAP) m[i] = 0;
  }
  return sharp(Buffer.from(m.map((v) => v * 255)), { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
}

async function review(job: Face | Num, base: Buffer, mask: Buffer, file: string) {
  const [W, H] = dims[job.page]!;
  const r = job.kind === "face" ? job.head : job.rect;
  const pad = Math.round(Math.max(r[2] - r[0], r[3] - r[1]) * 0.8);
  const box = { left: Math.max(0, r[0] - pad), top: Math.max(0, r[1] - pad), width: 0, height: 0 };
  box.width = Math.min(W, r[2] + pad) - box.left; box.height = Math.min(H, r[3] + pad) - box.top;
  const m = await sharp(mask).extract(box).extractChannel(0).raw().toBuffer();
  const b = await sharp(base).extract(box).removeAlpha().raw().toBuffer();
  if (file.endsWith("-mask.jpg")) for (let i = 0; i < m.length; i++) if (m[i]) { b[i * 3] = Math.round(b[i * 3]! * 0.5 + 127); b[i * 3 + 1] = Math.round(b[i * 3 + 1]! * 0.5); b[i * 3 + 2] = Math.round(b[i * 3 + 2]! * 0.5 + 60); }
  await sharp(b, { raw: { width: box.width, height: box.height, channels: 3 } }).resize(600, 600, { fit: "inside" }).jpeg({ quality: 88 }).toFile(file);
}

const todo = jobs.filter((j) => !only || only.includes(j.id));
const masks: Record<string, Buffer> = {};
for (const j of todo) {
  masks[j.id] = await maskFor(j);
  await writeFile(`${OUT}/${j.id}-mask.png`, masks[j.id]!);
  await review(j, await readFile(page[j.page]!), masks[j.id]!, `${OUT}/${j.id}-mask.jpg`);
}
console.log("masks", todo.map((j) => j.id).join(" "));
if (mode === "masks") process.exit(0);

const client = makeClient(s);
const run = limiter(4);
const report: unknown[] = [];
let total = 0;
const refParts = Object.fromEntries(await Promise.all(Object.entries(person).map(async ([k, p]) => [k, await Promise.all(p.refs.map(async (f) => imagePart(await fitInline(await readFile(`${REFS}/${f}`), 3_000_000))))])));
await Promise.all(todo.flatMap((j) => Array.from({ length: Number(nS) }, (_, k) => run(async () => {
  const orig = await readFile(page[j.page]!);
  const [W, H] = dims[j.page]!;
  const r = j.kind === "face" ? j.head : j.rect;
  const box = snapBox({ left: r[0], top: r[1], width: r[2] - r[0], height: r[3] - r[1] }, W, H, j.kind === "face" ? 120 : 150);
  let crop = await sharp(orig).extract(box).removeAlpha().png().toBuffer();
  // BLUR=1: blur the head zone in the crop, so the old features are gone but the pose and colours stay; the model
  // paints the new head into exactly that place.
  const blurHead = process.env.BLUR === "1" && j.kind === "face";
  if (blurHead) {
    const zm = await sharp(masks[j.id]!).extract(box).extractChannel(0).blur(6).toBuffer();
    const blurred = await sharp(crop).blur(Math.max(8, Math.round(box.width / 60))).removeAlpha().toBuffer();
    const alpha = await sharp(blurred).joinChannel(zm).png().toBuffer();
    crop = await sharp(crop).composite([{ input: alpha }]).png().toBuffer();
    await writeFile(`${OUT}/${j.id}-blur-input.png`, crop);
  }
  const size = chooseOutputSize(box.width, box.height, s.generation);
  const fx = Math.round(((r[0] + r[2]) / 2 - box.left) / box.width * 100), fy = Math.round(((r[1] + r[3]) / 2 - box.top) / box.height * 100);
  const prompt = j.kind === "face"
    ? blurHead
      ? `The first image is a painted illustration from a children's storybook in which one adult footballer's head (at about ${fx}% from the left and ${fy}% from the top) has been blurred out. Paint his head back into exactly that blurred area, in the same position, size, tilt and pose that the blurred shape shows (leaning in close and smiling), as ${person[j.who].name}, the Jordan national team footballer shown in the reference photos that follow (use them only for his facial features, hair, beard and skin tone; do not copy their photo look, lighting or background). Match the illustration's painting style exactly, like the other painted faces in the picture (not photographic). Do not change anything outside the blurred area. Return the whole image at the same framing.`
      : `Edit the first image, a painted illustration from a children's storybook. Repaint the face and hair of the adult footballer whose head is at about ${fx}% from the left and ${fy}% from the top of the image, so he is clearly recognisable as ${person[j.who].name}, the Jordan national team footballer shown in the reference photos that follow (use them only for his facial features, hair, beard and skin tone; do not copy their photo look, lighting or background). Keep the illustration's painting style exactly, matching the other painted faces in the picture (not photographic), and keep the same head angle, size, position, expression and lighting. Keep every other person and everything else in the image identical. Return the whole edited image at the same framing.`
    : `Edit this image, a painted illustration from a children's storybook. Change the shirt number "${j.from}" ${j.where} to "${j.to}". Use exactly the same printed font, colour, size, position and fabric folds as the existing number. Change nothing else. Return the whole edited image at the same framing.`;
  const tag = `${j.id}${blurHead ? "-b" : ""}-c${k + 1}`;
  try {
    const g = await generateImage(client, s, { model: "gemini-3-pro-image", parts: [imagePart(crop), ...(j.kind === "face" ? refParts[j.who]! : []), { text: prompt }], size, aspectRatio: box.ratio });
    total += g.costUsd;
    await writeFile(`${OUT}/${tag}-raw.png`, g.png);
    const c = await composite(orig, g.png, masks[j.id]!, box, s, { matchSkin: false });
    if (!c.ok) throw new Error(c.reason);
    await writeFile(`${OUT}/${tag}-page.png`, c.image);
    await review(j, c.image, masks[j.id]!, `${OUT}/${tag}.jpg`);
    let ocr: unknown = null;
    if (j.kind === "number") {
      const read = await readArtText(client, s, await sharp(c.image).extract({ left: j.rect[0], top: j.rect[1], width: j.rect[2] - j.rect[0], height: j.rect[3] - j.rect[1] }).png().toBuffer(), j.to);
      total += read.costUsd;
      ocr = { exact: read.exact, reads: read.reads.map((x) => x.text) };
    }
    report.push({ id: tag, model: "gemini-3-pro-image", size, ratio: box.ratio, box, prompt, refs: j.kind === "face" ? person[j.who].refs : [], outSize: [g.width, g.height], costUsd: g.costUsd, ocr, status: "ok" });
    console.log(tag, "ok", size, `$${g.costUsd.toFixed(3)}`, ocr ? JSON.stringify(ocr) : "");
  } catch (e) {
    report.push({ id: tag, status: "error", error: (e as Error).message });
    console.log(tag, "FAILED", (e as Error).message.slice(0, 200));
  }
}))));
await writeFile(`${OUT}/report-${Date.now()}.json`, JSON.stringify({ totalUsd: total, generations: report }, null, 1));
console.log("total $" + total.toFixed(3));
process.exit(0);
