// One-off: find where a shirt number is drawn on a story's draft pages (vision model boxes), saved to JSON for review.
import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { getDb } from "../src/db/client";
import { fitInline, generateJson, imagePart, makeClient } from "../src/pipeline/genai";
import { loadSettings } from "../src/settings/load";
const [S, num, ...pages] = process.argv.slice(2) as [string, string, ...string[]];
const s = await loadSettings(await getDb());
const client = makeClient(s);
const res: Record<string, unknown> = {};
let cost = 0;
await Promise.all(pages.map(async (n) => {
  const [sid, path, w, h] = execSync(`sqlite3 -separator '|' storage/app.sqlite "select s.id, s.original_path, s.width, s.height from scenes s join story_pages p on p.id=s.story_page_id where p.story_id='${S}' and p.number=${n} and s.story_version_id is null;"`).toString().trim().split("|");
  if (!sid) return;
  const img = await fitInline(await readFile(path!), 4_000_000);
  const r = await generateJson<{ items: { where: string; text: string; box_2d: number[] }[] }>(client, s, {
    model: s.models.visionJudge,
    parts: [imagePart(img), { text: `Find every place in this illustration where the number ${num} is drawn as printed digits: on a football shirt (back or front), shorts, or a board. Ignore every other number. For each, return where (e.g. "back of the main boy's shirt", "substitution board"), the exact text you read, and box_2d = [ymin, xmin, ymax, xmax] on a 0-1000 grid tightly around the digits only. Return {"items": []} if there is none.` }],
    schema: { type: "object", properties: { items: { type: "array", items: { type: "object", properties: { where: { type: "string" }, text: { type: "string" }, box_2d: { type: "array", items: { type: "number" } } }, required: ["where", "text", "box_2d"] } } }, required: ["items"] },
  });
  cost += r.costUsd;
  res[n] = { sceneId: sid, width: +w!, height: +h!, items: r.value.items };
}));
await writeFile("out/order-test/review/numbers.json", JSON.stringify(res, null, 1));
for (const [n, v] of Object.entries(res)) console.log(n, JSON.stringify((v as { items: unknown[] }).items));
console.log("cost", cost.toFixed(4));
process.exit(0);
