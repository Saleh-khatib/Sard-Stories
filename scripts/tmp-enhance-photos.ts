// One-off: enhance an order's family photos through the Image studio (Gemini), keeping each real person's identity.
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { StudioOptionsSchema } from "../src/pipeline/studio";
import { readBatch, readUpload, startBatch, STUDIO_ROOT } from "../src/server/studio";
// args: <dir holding <tag>.png> [size] [tags,comma-separated]
const [dir, size = "2K", tagList = "saleh,mum,dad,sister"] = process.argv.slice(2) as [string, string, string];
const extra = "This is a real photograph of a real person, not an illustration. Keep it a natural photograph and keep the person's identity exactly: face shape, every facial feature, skin tone, hair line, hair colour and texture, eye colour, expression and age. Only restore detail, sharpness and clean light; do not beautify, slim, smooth the skin, change make-up, or make the person look younger or older.";
const opts = StudioOptionsSchema.parse({ mode: "enhance", model: "gemini-3-pro-image", ratio: "auto", size, versions: 1, prompt: extra, improvePrompt: false });
const imgs = await Promise.all(tagList.split(",").map(async (t) => readUpload(`${t}.png`, await readFile(`${dir}/${t}.png`))));
let b = await startBatch(opts, imgs);
while (b.state === "running") { await new Promise((r) => setTimeout(r, 4000)); b = (await readBatch(b.id))!; }
for (const j of b.jobs) for (const v of j.versions) console.log(j.name, v.file ? `${v.width}x${v.height} ${join(STUDIO_ROOT, v.file)}` : `ERROR ${v.error?.slice(0, 200)}`, "match", v.structureMatch, "aspectErr", v.aspectErrorPct, "cost", v.costUsd, JSON.stringify(v.warnings));
console.log("total $", b.totalCostUsd);
process.exit(0);
