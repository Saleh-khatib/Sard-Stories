// One-off: page 11 with Mum's best flagged try pasted in, and zooms of the family and Adam, old test vs new.
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { execSync } from "node:child_process";
const R = "out/order-test/review";
const page = await readFile("storage/orders/ord-ce88e7cb/scenes/world-cup-dream-68e198-v3-p11.png");
const row = execSync(`sqlite3 storage/app.sqlite "select composite_path, json_extract(inputs,'$.cropBox') from scene_renders where instance_id='inst-cb178468-v3' and composite_path is not null order by json_extract(qa_scores,'$.vision.overall') desc, id desc;"`).toString().trim();
const { existsSync } = await import("node:fs");
const [cp, boxJson] = row.split("\n").map((l) => l.split("|")).find(([f]) => existsSync(f!))!;
const box = JSON.parse(boxJson!);
const maskCrop = await sharp("storage/stories/world-cup-dream-68e198/versions/v3/assets/masks-x4/inst-cb178468.png").extract(box).greyscale().blur(2).raw().toBuffer();
const rgb = await sharp(await readFile(cp!)).removeAlpha().raw().toBuffer();
const rgba = Buffer.alloc(box.width * box.height * 4);
for (let i = 0; i < box.width * box.height; i++) { rgba[i * 4] = rgb[i * 3]!; rgba[i * 4 + 1] = rgb[i * 3 + 1]!; rgba[i * 4 + 2] = rgb[i * 3 + 2]!; rgba[i * 4 + 3] = maskCrop[i]!; }
const piece = await sharp(rgba, { raw: { width: box.width, height: box.height, channels: 4 } }).png().toBuffer();
const full = process.env.NO_PASTE ? page : await sharp(page).composite([{ input: piece, left: box.left, top: box.top }]).png().toBuffer();
await sharp(full).resize(1600).png().toFile(`${R}/${process.env.PREFIX ?? "5"}-p11-new-preview.png`);
const old = await readFile(`${R}/3-p11-preview-with-best-flagged-tries.png`); // 1024 px
const zoom = async (name: string, x: number, y: number, w: number, h: number) => {
  const a = await sharp(old).extract({ left: x, top: y, width: w, height: h }).resize(w * 4, h * 4, { kernel: "lanczos3" }).png().toBuffer();
  const b = await sharp(full).extract({ left: x * 4, top: y * 4, width: w * 4, height: h * 4 }).png().toBuffer();
  const H = 900;
  const ra = await sharp(a).resize({ height: H }).png().toBuffer(), rb = await sharp(b).resize({ height: H }).png().toBuffer();
  const wa = (await sharp(ra).metadata()).width!;
  await sharp({ create: { width: wa * 2 + 12, height: H, channels: 3, background: "#fff" } }).composite([{ input: ra, left: 0, top: 0 }, { input: rb, left: wa + 12, top: 0 }]).png().toFile(`${R}/${name}`);
};
await zoom(`${process.env.PREFIX ?? "6"}-p11-family-old-vs-new.png`, 100, 120, 340, 450);
await zoom(`${process.env.PREFIX ?? "7"}-p11-adam-old-vs-new.png`, 620, 120, 320, 300);
console.log("mum best try", cp, box);
