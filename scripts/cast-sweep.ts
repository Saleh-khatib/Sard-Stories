import "dotenv/config";
import { readFileSync } from "node:fs";
import { getDb } from "../src/db/client";
import { headDetections, storyPages } from "../src/db/schema";
import { suggestCast } from "../src/pipeline/cast";

// Offline check of the matching on stored detections: random seeds (one hero head per view), score suggestions against Gemini's "main" flag.
const db = await getDb();
const heads = await db.select().from(headDetections);
const pages = new Map((await db.select().from(storyPages)).map((p) => [p.id, p.number]));
const gt = JSON.parse(readFileSync("out/gemini-heads.json", "utf8")).pages as { page: number; heads: { box: number[]; main: boolean; view: string }[] }[];
const iou = (a: number[], b: number[]) => { const iw = Math.max(0, Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!)), ih = Math.max(0, Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!)); const i = iw * ih, u = (a[2]! - a[0]!) * (a[3]! - a[1]!) + (b[2]! - b[0]!) * (b[3]! - b[1]!) - i; return u ? i / u : 0; };
const truth = new Map<string, { main: boolean; view: string }>();
for (const h of heads) { let best = { v: 0.3, main: false, view: "" }; for (const g of gt.find((x) => x.page === pages.get(h.pageId))?.heads ?? []) { const v = iou(h.box, g.box); if (v > best.v) best = { v, main: g.main, view: g.view }; } truth.set(h.id, best); }

let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const trials: string[][] = [];
for (let t = 0; t < 30; t++) { const s: string[] = []; for (const v of ["front", "side", "back"]) { const c = heads.filter((h) => truth.get(h.id)!.main && truth.get(h.id)!.view === v); if (c.length) s.push(c[Math.floor(rnd() * c.length)]!.id); } trials.push(s); }

const evalCfg = (min: number, margin: number, boost: number, pen: number) => {
  let P = 0, R = 0, F = 0;
  for (const seeds of trials) {
    const input = heads.map((h) => ({ id: h.id, embedding: h.embedding, castId: seeds.includes(h.id) ? "hero" : null, ignored: false, pageId: h.pageId, area: (h.box[2] - h.box[0]) * (h.box[3] - h.box[1]) }));
    const out = suggestCast(input, { min, margin, largestBoost: boost, pagePenalty: pen });
    let tp = 0, fp = 0, fn = 0;
    for (const s of out) { const pred = s.castId === "hero", t = truth.get(s.headId)!.main; if (pred && t) tp++; else if (pred) fp++; else if (t) fn++; }
    P += tp / Math.max(tp + fp, 1); R += tp / Math.max(tp + fn, 1); F += (2 * tp) / Math.max(2 * tp + fp + fn, 1);
  }
  return { P: +(P / trials.length).toFixed(2), R: +(R / trials.length).toFixed(2), F1: +(F / trials.length).toFixed(2) };
};
const rows: { cfg: string; P: number; R: number; F1: number }[] = [];
for (const [boost, pen] of [[0, 0], [0.2, 0.2]] as const) for (const min of [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0]) for (const margin of [0, 0.05]) rows.push({ cfg: `priors ${boost ? "on " : "off"} min ${min} margin ${margin}`, ...evalCfg(min, margin, boost, pen) });
rows.sort((a, b) => b.F1 - a.F1);
for (const r of rows.slice(0, 8)) console.log(r.cfg.padEnd(36), `P ${r.P} R ${r.R} F1 ${r.F1}`);
console.log("best without priors:", rows.filter((r) => r.cfg.includes("off"))[0]);
