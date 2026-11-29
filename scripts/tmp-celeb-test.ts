// One-off: can the image model repaint page 47's two players as Messi / Ronaldo by name (optionally with reference photos)?
// usage: tsx scripts/tmp-celeb-test.ts [refs]   (refs: uses out/celeb-test/refs/{messi,ronaldo}-*.{jpg,png})
import "dotenv/config";
import { readdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
import { fitInline, generateImage, imagePart, makeClient } from "../src/pipeline/genai";
const useRefs = process.argv[2] === "refs";
const PAGE = "storage/stories/world-cup-dream-68e198/pages-x4/p7381bc8b.png";
const people = [
  { key: "messi", name: "Lionel Messi", team: "Argentina (light blue and white stripes, number 10)", box: { left: 2176, top: 0, width: 1270, height: 1180 } },
  { key: "ronaldo", name: "Cristiano Ronaldo", team: "Portugal (red and green, number 7, captain's armband)", box: { left: 907, top: 1949, width: 1270, height: 1224 } },
];
const settings = await loadSettings(await getDb());
const client = makeClient(settings);
const models = ["gemini-3-pro-image", "gemini-3.1-flash-image"];
const tag = useRefs ? "refs" : "name";
let total = 0;
await Promise.all(people.flatMap((p) => models.map(async (model) => {
  const crop = await sharp(PAGE).extract(p.box).png().toBuffer();
  await writeFile(`out/celeb-test/${p.key}-crop.png`, crop);
  const refs = useRefs ? (await readdir("out/celeb-test/refs")).filter((f) => f.startsWith(p.key)) : [];
  const refParts = await Promise.all(refs.map(async (f) => imagePart(await fitInline(await sharp(await readFile(`out/celeb-test/refs/${f}`)).png().toBuffer(), 3_000_000))));
  const prompt = `Edit the first image, a painted illustration from a children's storybook. The adult footballer playing for ${p.team} should be clearly recognisable as ${p.name}: repaint his face and hair so they match ${p.name}'s real likeness${refs.length ? " as shown in the reference photos that follow (use them only for his face, hair and beard; do not copy their lighting, background or photo look)" : ""}. Keep exactly the same painting style, brushwork, colours and lighting as the illustration, the same head position, angle, size and expression direction, the same body, shirt, pose and background. Change nothing else. Return the whole edited image at the same framing.`;
  try {
    const r = await generateImage(client, settings, { model, parts: [imagePart(crop), ...refParts, { text: prompt }], size: "2K", aspectRatio: "1:1" });
    total += r.costUsd;
    await writeFile(`out/celeb-test/${p.key}-${tag}-${model}.png`, r.png);
    console.log(p.key, model, "ok", r.width, "x", r.height, `$${r.costUsd.toFixed(3)}`, `${Math.round(r.ms / 1000)}s`);
  } catch (e) {
    console.log(p.key, model, "FAILED", (e as Error).message.slice(0, 300));
  }
})));
console.log("total $" + total.toFixed(3));
process.exit(0);
