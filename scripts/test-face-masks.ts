import "dotenv/config";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { fitInline, generateJson, imagePart, makeClient } from "../src/pipeline/genai";
import { distanceToZero, invert } from "../src/pipeline/maskops";
import { limiter } from "../src/pipeline/studio";
import { suggestOutline } from "../src/pipeline/suggest";
import { loadSettings } from "../src/settings/load";

// Tests click-to-mask on real story pages: find every head, outline each one, save overlays for review.
const pagesDir = process.argv[2] ?? "storage/stories/world-cup/pages";
const outDir = process.argv[3] ?? "out/face-test";
const only = process.argv[4]?.split(",").map(Number);
const growPct = Number(process.env.GROW_PCT ?? 12);
await mkdir(outDir, { recursive: true });

const settings = await loadSettings();
const client = makeClient(settings);
const schedule = limiter(3);

type Head = { x: number; y: number; w: number; h: number; view: string; age: string; main: boolean };
const DETECT = "List every human head or face visible in this children's book illustration, including adults and teammates, but skip faces smaller than 3% of the image width. For each give the box around the head (hair to chin, x y w h on a 0-1000 grid, x from the left edge, y from the top), the view (front, side or back), the age group (child, teen, adult) and main = true only for the single main boy character if he is present. Return an empty list if there are no heads.";
const SCHEMA = { type: "object", properties: { heads: { type: "array", items: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" }, view: { type: "string" }, age: { type: "string" }, main: { type: "boolean" } }, required: ["x", "y", "w", "h", "view", "age", "main"] } } }, required: ["heads"] };

const COLORS: [number, number, number][] = [[255, 0, 0], [0, 110, 255], [255, 170, 0], [160, 0, 255], [0, 190, 90], [255, 0, 160]];
const results: Record<string, unknown>[] = [];
let cost = 0;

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
  const heads = (det.value.heads ?? []).filter((h) => h.w > 0 && h.h > 0);
  const overlay = Buffer.from(await sharp(flat).raw().toBuffer());
  const channels = 3;
  const bins: Uint8Array[] = [];
  const rows: Record<string, unknown>[] = [];

  for (const [i, h] of heads.entries()) {
    const click = { x: ((h.x + h.w / 2) / 1000) * W, y: ((h.y + h.h / 2) / 1000) * H };
    const started = Date.now();
    try {
      const o = await schedule(() => suggestOutline(client, settings, flat, click));
      cost += o.costUsd;
      const pts = o.points.map((p) => `${(p.x * W).toFixed(1)},${(p.y * H).toFixed(1)}`).join(" ");
      const raw = await sharp(Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><rect width="${W}" height="${H}" fill="#000"/><polygon points="${pts}" fill="#fff"/></svg>`)).greyscale().raw().toBuffer();
      const bin = new Uint8Array(W * H);
      let minY = H, maxY = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((raw[y * W + x] as number) > 127) { bin[y * W + x] = 1; minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
      const grow = ((maxY - minY) * growPct) / 100;
      const d = distanceToZero(invert(bin), W, H);
      let grown = 0;
      for (let k = 0; k < bin.length; k++) if (bin[k] || (d[k] as number) <= grow) { bin[k] = 1; grown++; }
      bins.push(bin);
      const c = COLORS[i % COLORS.length] as [number, number, number];
      for (let k = 0; k < bin.length; k++) if (bin[k]) for (let ch = 0; ch < 3; ch++) overlay[k * channels + ch] = Math.round((overlay[k * channels + ch] as number) * 0.5 + c[ch]! * 0.5);
      const boxArea = (h.w / 1000) * W * ((h.h / 1000) * H);
      rows.push({ head: i + 1, view: h.view, age: h.age, main: h.main, containsClick: o.containsClick, areaPct: +((grown / (W * H)) * 100).toFixed(2), vsBox: +(grown / boxArea).toFixed(2), secs: +((Date.now() - started) / 1000).toFixed(1) });
    } catch (e) {
      rows.push({ head: i + 1, error: (e instanceof Error ? e.message : String(e)).slice(0, 120) });
    }
  }
  let overlaps = 0;
  for (let a = 0; a < bins.length; a++) for (let b = a + 1; b < bins.length; b++) { let n2 = 0; for (let k = 0; k < bins[a]!.length; k++) if (bins[a]![k] && bins[b]![k]) n2++; if (n2) overlaps++; }
  await sharp(overlay, { raw: { width: W, height: H, channels: 3 } }).resize({ width: 640 }).png().toFile(join(outDir, `p${String(n).padStart(2, "0")}.png`));
  results.push({ page: n, heads: heads.length, overlaps, rows });
  console.log(`p${n}: ${heads.length} head(s)${heads.some((h) => h.main) ? " (main boy)" : ""}${overlaps ? ` OVERLAP x${overlaps}` : ""} ${rows.filter((r) => r.error).length ? "ERRORS" : ""}`);
}

const nums = only ?? Array.from({ length: 68 }, (_, i) => i + 1);
await Promise.all(nums.map((n) => page(n)));
results.sort((a, b) => (a.page as number) - (b.page as number));
await writeFile(join(outDir, "results.json"), JSON.stringify({ growPct, results, costUsd: cost }, null, 2));
console.log(`done: ${results.length} pages, $${cost.toFixed(3)}`);
