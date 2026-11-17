import "dotenv/config";
import { readFileSync } from "node:fs";

// End to end check against the running app: tag the hero with a few seeds, find matches, tune, and score against Gemini's "main" flag.
const base = "http://localhost:3000";
const j = async (u: string, init?: RequestInit) => { const r = await fetch(base + u, init); const t = await r.json(); if (!r.ok) throw new Error(t.error); return t; };
const post = (b: unknown, m = "POST") => ({ method: m, headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const stories = (await j("/api/stories")).stories;
const sid = stories.find((s: { name: string }) => s.name.includes("World Cup")).id;
await j(`/api/stories/${sid}/tune`, { method: "DELETE" });
let d = await j(`/api/stories/${sid}`);
for (const h of d.heads) await j(`/api/stories/${sid}/heads`, post({ headIds: [h.id], castId: null, ignored: false }, "PATCH"));
for (const c of d.cast) await j(`/api/stories/${sid}/cast/${c.id}`, { method: "DELETE" });
const hero = (await j(`/api/stories/${sid}/cast`, post({ name: "Hero" }))).cast;
d = await j(`/api/stories/${sid}`);

const gt = JSON.parse(readFileSync("out/gemini-heads.json", "utf8")).pages as { page: number; heads: { box: number[]; main: boolean; view: string }[] }[];
const iou = (a: number[], b: number[]) => { const iw = Math.max(0, Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!)), ih = Math.max(0, Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!)); const i = iw * ih, u = (a[2]! - a[0]!) * (a[3]! - a[1]!) + (b[2]! - b[0]!) * (b[3]! - b[1]!) - i; return u ? i / u : 0; };
const isMain = new Map<string, { main: boolean; view: string }>();
for (const h of d.heads) {
  const p = gt.find((g) => g.page === h.page);
  let best = { v: 0.3, main: false, view: "" };
  for (const g of p?.heads ?? []) { const v = iou(h.box, g.box); if (v > best.v) best = { v, main: g.main, view: g.view }; }
  isMain.set(h.id, { main: best.main, view: best.view });
}
// Seeds: the first main head of each view.
const seeds: string[] = [];
for (const v of ["front", "side", "back"]) { const s = d.heads.find((h: { id: string }) => isMain.get(h.id)?.main && isMain.get(h.id)?.view === v); if (s) seeds.push(s.id); }
await j(`/api/stories/${sid}/heads`, post({ headIds: seeds, castId: hero.id }, "PATCH"));
const score = async (label: string) => {
  const x = await j(`/api/stories/${sid}`);
  let tp = 0, fp = 0, fn = 0;
  for (const h of x.heads) { const pred = h.castId === hero.id || (!h.castId && h.suggestedCastId === hero.id), truth = isMain.get(h.id)?.main; if (pred && truth) tp++; else if (pred) fp++; else if (truth) fn++; }
  console.log(label, { seeds: seeds.length, tp, fp, fn, precision: +(tp / Math.max(tp + fp, 1)).toFixed(2), recall: +(tp / Math.max(tp + fn, 1)).toFixed(2) });
};
const other = (await j(`/api/stories/${sid}/cast`, post({ name: "Others" }))).cast;
const BATCH = Number(process.env.BATCH ?? 30);
type H = { id: string; castId: string | null; suggestedCastId: string | null; suggestedScore: number | null };
console.log("round 0 (seeds only): suggest", await j(`/api/stories/${sid}/suggest`, { method: "POST" }));
await score("round 0");
for (let round = 1; round <= 4; round++) {
  // The author reviews the BATCH most confident suggestions: correct ones are confirmed, wrong ones are tagged as someone else.
  const x: { heads: H[] } = await j(`/api/stories/${sid}`);
  const review = x.heads.filter((h) => !h.castId && h.suggestedCastId).sort((a, b) => (b.suggestedScore ?? 0) - (a.suggestedScore ?? 0)).slice(0, BATCH);
  const yes = review.filter((h) => isMain.get(h.id)?.main).map((h) => h.id), no = review.filter((h) => !isMain.get(h.id)?.main).map((h) => h.id);
  if (yes.length) await j(`/api/stories/${sid}/heads`, post({ headIds: yes, castId: hero.id }, "PATCH"));
  if (no.length) await j(`/api/stories/${sid}/heads`, post({ headIds: no, castId: other.id }, "PATCH"));
  // Also add some untagged non-hero heads as Others, the way an author would tag the coach and teammates.
  const extra = x.heads.filter((h) => !h.castId && !h.suggestedCastId && !isMain.get(h.id)?.main).slice(0, 10).map((h) => h.id);
  if (extra.length) await j(`/api/stories/${sid}/heads`, post({ headIds: extra, castId: other.id }, "PATCH"));
  if (process.env.TUNE === "1") await j(`/api/stories/${sid}/tune`, { method: "POST" });
  await j(`/api/stories/${sid}/suggest`, { method: "POST" });
  await score(`round ${round} (reviewed ${review.length}: ${yes.length} right, ${no.length} wrong)`);
}
