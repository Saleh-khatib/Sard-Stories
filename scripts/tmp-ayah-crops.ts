import sharp from "sharp";
const D = "out/order-test/ayah";
const crops: [string, string, number, number, number, number][] = [
  ["saleh", "src-ayah.webp", 300, 215, 300, 330],
  ["ayah2", "src-family.webp", 400, 560, 230, 330],
  ["mum", "src-family.webp", 262, 305, 180, 270],
  ["sister", "src-family.webp", 425, 270, 240, 330],
];
for (const [n, f, left, top, width, height] of crops) await sharp(`${D}/${f}`).extract({ left, top, width, height }).png().toFile(`${D}/crop-${n}.png`);
const m = await sharp(`${D}/src-family.webp`).metadata(); console.log(m.width, m.height);
