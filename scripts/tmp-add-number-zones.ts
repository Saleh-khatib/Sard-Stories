// One-off: add shirt-number art-text zones (kept as drawn for now) from reviewed boxes, through the app's instances API.
// Each box gets a margin and is trimmed so it never touches another zone on the page.
import { readFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import sharp from "sharp";
import { readMaskBinary } from "../src/pipeline/maskops";
const [num, padPct, ...picks] = process.argv.slice(2) as [string, string, ...string[]]; // picks: "59:a,c,d" or "41"
const d = JSON.parse(await readFile("out/order-test/review/numbers.json", "utf8")) as Record<string, { sceneId: string; width: number; height: number; items: { where: string; box_2d: number[] }[] }>;
for (const pick of picks) {
  const [n, letters] = pick.split(":") as [string, string?];
  const v = d[n]!;
  const { width: W, height: H, sceneId } = v;
  const others = execSync(`sqlite3 -separator '|' storage/app.sqlite "select mask_path, age_stage from instances where scene_id='${sceneId}'"`).toString().trim().split("\n").filter(Boolean).map((l) => l.split("|"));
  const block = new Uint8Array(W * H);
  const R = 8; // keep this many pixels clear of every other zone
  for (const [mp] of others) {
    const { bin } = await readMaskBinary(await readFile(mp!), 128);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!bin[y * W + x]) continue;
      for (let dy = -R; dy <= R; dy++) { const yy = y + dy; if (yy < 0 || yy >= H) continue; for (let dx = -R; dx <= R; dx++) { const xx = x + dx; if (xx >= 0 && xx < W) block[yy * W + xx] = 1; } }
    }
  }
  const stage = others.find((o) => o[1] !== "child")?.[1] ?? others[0]?.[1] ?? "child";
  const items = v.items.map((it, i) => ({ it, l: String.fromCharCode(97 + i) })).filter((x) => !letters || letters.split(",").includes(x.l));
  for (const { it, l } of items) {
    const [y1, x1, y2, x2] = it.box_2d.map((q) => q / 1000) as [number, number, number, number];
    const px = ((x2 - x1) * W * +padPct) / 100, py = ((y2 - y1) * H * +padPct) / 100;
    const L = Math.max(0, Math.round(x1 * W - px)), T = Math.max(0, Math.round(y1 * H - py)), R = Math.min(W, Math.round(x2 * W + px)), B = Math.min(H, Math.round(y2 * H + py));
    const mask = Buffer.alloc(W * H);
    let count = 0;
    for (let y = T; y < B; y++) for (let x = L; x < R; x++) { const i = y * W + x; if (!block[i]) { mask[i] = 255; count++; } }
    const png = await sharp(mask, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
    const form = new FormData();
    form.set("meta", JSON.stringify({ kind: "art_text", slotKey: "saleh", ageStage: stage, view: "front", originalWords: num.split(">")[0], newWordsTemplate: num.split(">").pop() }));
    form.set("mask", new Blob([new Uint8Array(png)], { type: "image/png" }), "mask.png");
    const r = await fetch(`http://localhost:3000/api/scenes/${sceneId}/instances`, { method: "POST", body: form });
    console.log(`p${n}${l}`, it.where, r.status, r.ok ? `${count} px` : await r.text());
  }
}
