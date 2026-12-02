// One-off: ask the vision model where the shirt maker logos are on each page (for the KELME logo fix), and draw
// the boxes on a preview for review. Writes <out>/logos.json and <out>/<page>-boxes.png.
// usage: tmp-find-maker-logos.ts PAGES_DIR LOGO_PNG OUT_DIR p031 p033 ...
import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { generateJson, imagePart, makeClient } from "../src/pipeline/genai";
import { loadSettings } from "../src/settings/load";

const [dir, crestPng, out, ...pages] = process.argv.slice(2) as [string, string, string, ...string[]];
await mkdir(out, { recursive: true });
const s = await loadSettings();
const client = makeClient(s);
const crest = await sharp(crestPng).flatten({ background: "#ffffff" }).resize({ height: 400 }).png().toBuffer();
const prompt =
  "Image 1 is a painted illustration. Image 2 is the KELME sportswear logo (a black paw print above the word KELME). Find EVERY sportswear maker logo printed on the chest of a white Jordan football shirt in image 1 (a small black mark with a short word under or beside it, on the opposite side of the chest from the red shield crest), including small ones. Do not include the shield crests, numbers, names, flags or medals. For each, return a tight bounding box around the mark and its word as box_2d [ymin, xmin, ymax, xmax] in 0-1000 coordinates of image 1, and visible: true if it is a correct, clearly readable KELME logo like image 2, false if it is garbled, wrong or unreadable.";
const schema = { type: "object", properties: { crests: { type: "array", items: { type: "object", properties: { box_2d: { type: "array", items: { type: "number" } }, visible: { type: "boolean" } }, required: ["box_2d", "visible"] } } }, required: ["crests"] };
const all: Record<string, { box: [number, number, number, number]; visible: boolean }[]> = {};
let cost = 0;
await Promise.all(pages.map(async (p) => {
  const src = `${dir}/${p}.png`;
  const { width: W = 0, height: H = 0 } = await sharp(src).metadata();
  const small = await sharp(src).resize(2048, 2048, { fit: "inside" }).png().toBuffer();
  const r = await generateJson<{ crests: { box_2d: number[]; visible: boolean }[] }>(client, s, { model: s.models.visionJudge, parts: [imagePart(small), imagePart(crest), { text: prompt }], schema });
  cost += r.costUsd;
  const boxes = r.value.crests.map((c) => {
    const [y0, x0, y1, x1] = c.box_2d as [number, number, number, number];
    return { box: [Math.round((x0 * W) / 1000), Math.round((y0 * H) / 1000), Math.round(((x1 - x0) * W) / 1000), Math.round(((y1 - y0) * H) / 1000)] as [number, number, number, number], visible: c.visible };
  });
  all[p] = boxes;
  const k = 1200 / W, h2 = Math.round(H * k);
  const rects = boxes.map((b, i) => `<rect x="${b.box[0] * k}" y="${b.box[1] * k}" width="${b.box[2] * k}" height="${b.box[3] * k}" fill="none" stroke="${b.visible ? "#00e5ff" : "#ff00ff"}" stroke-width="3"/><text x="${b.box[0] * k}" y="${Math.max(20, b.box[1] * k - 4)}" font-size="22" fill="#00e5ff" font-family="Helvetica">${i}</text>`).join("");
  const svg = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${h2}">${rects}</svg>`)).resize(1200, h2).png().toBuffer();
  await sharp(await sharp(src).resize(1200, h2).png().toBuffer()).composite([{ input: svg, left: 0, top: 0 }]).png().toFile(`${out}/${p}-boxes.png`);
  console.log(p, boxes.length);
}));
await writeFile(`${out}/logos.json`, JSON.stringify(all, null, 1));
console.log(`cost $${cost.toFixed(3)}`);
process.exit(0);
