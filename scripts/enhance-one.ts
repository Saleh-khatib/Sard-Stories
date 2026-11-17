import "dotenv/config";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { StudioOptionsSchema } from "../src/pipeline/studio";
import { readBatch, readUpload, startBatch } from "../src/server/studio";

// Enhance one image through the Image studio pipeline: tsx scripts/enhance-one.ts <image> [model] [size] [versions]
const [file, model = "gemini-3-pro-image", size = "4K", versions = "1"] = process.argv.slice(2);
if (!file) throw new Error("usage: tsx scripts/enhance-one.ts <image> [model] [size] [versions]");
const opts = StudioOptionsSchema.parse({ mode: "enhance", model, ratio: "auto", size, versions: Number(versions), prompt: "", improvePrompt: false });
const img = await readUpload(basename(file), await readFile(file));
let b = await startBatch(opts, [img]);
console.log("batch", b.id, "started");
while (b.state === "running") {
  await new Promise((r) => setTimeout(r, 4000));
  b = (await readBatch(b.id))!;
}
for (const j of b.jobs) for (const v of j.versions) console.log(j.name, "v" + v.n, v.file ? `${v.width}x${v.height} ${v.file}` : `ERROR ${v.error?.slice(0, 160)}`, "match", v.structureMatch, "sharpGain", v.sharpnessGain, "cost", v.costUsd, "warnings", JSON.stringify(v.warnings));
console.log("batch total $", b.totalCostUsd);
