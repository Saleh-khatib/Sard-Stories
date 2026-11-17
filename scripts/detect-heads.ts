import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { fitInline, generateJson, imagePart, makeClient } from "../src/pipeline/genai";
import { limiter } from "../src/pipeline/studio";
import { loadSettings } from "../src/settings/load";

// Detection only (no outlines): saves Gemini's head boxes in pixels as ground truth for scoring local detectors.
const pagesDir = process.argv[2] ?? "storage/stories/world-cup/pages";
const outFile = process.argv[3] ?? "out/gemini-heads.json";
await mkdir(join(outFile, ".."), { recursive: true });

const settings = await loadSettings();
const client = makeClient(settings);
const schedule = limiter(3);

type Head = { x: number; y: number; w: number; h: number; view: string; age: string; main: boolean };
const DETECT = "List every human head or face visible in this children's book illustration, including adults and teammates, but skip faces smaller than 3% of the image width. For each give the box around the head (hair to chin, x y w h on a 0-1000 grid, x from the left edge, y from the top), the view (front, side or back), the age group (child, teen, adult) and main = true only for the single main boy character if he is present. Return an empty list if there are no heads.";
const SCHEMA = { type: "object", properties: { heads: { type: "array", items: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" }, view: { type: "string" }, age: { type: "string" }, main: { type: "boolean" } }, required: ["x", "y", "w", "h", "view", "age", "main"] } } }, required: ["heads"] };

let cost = 0;
const pages: { page: number; width: number; height: number; heads: (Head & { box: number[] })[] }[] = [];

async function page(n: number) {
  const file = join(pagesDir, `p${String(n).padStart(2, "0")}-1.png`);
  let png: Buffer;
  try { png = await readFile(file); } catch { return; }
  const meta = await sharp(png).metadata();
  const W = meta.width ?? 0, H = meta.height ?? 0;
  const flat = await sharp(png).flatten({ background: "#ffffff" }).png().toBuffer();
  const sendable = await fitInline(flat, settings.generation.maxInlineBytes);
  const det = await schedule(() => generateJson<{ heads: Head[] }>(client, settings, { model: settings.models.maskSuggest, parts: [imagePart(sendable), { text: DETECT }], schema: SCHEMA }));
  cost += det.costUsd;
  const heads = (det.value.heads ?? []).filter((h) => h.w > 0 && h.h > 0).map((h) => ({
    ...h,
    box: [h.x, h.y, h.x + h.w, h.y + h.h].map((v, i) => Math.round((v / 1000) * (i % 2 === 0 ? W : H))),
  }));
  pages.push({ page: n, width: W, height: H, heads });
  console.log(`p${n}: ${heads.length} head(s)${heads.some((h) => h.main) ? " (main)" : ""}`);
}

await Promise.all(Array.from({ length: 68 }, (_, i) => page(i + 1)));
pages.sort((a, b) => a.page - b.page);
await writeFile(outFile, JSON.stringify({ costUsd: cost, pages }, null, 2));
console.log(`done: ${pages.length} pages, $${cost.toFixed(3)}`);
