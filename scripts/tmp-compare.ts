// One-off: side-by-side sheet of image pairs at one height. usage: tmp-compare.ts OUT.png H a1 b1 a2 b2 ...
import sharp from "sharp";
const [out, h, ...files] = process.argv.slice(2) as [string, string, ...string[]];
const H = Number(h);
const tiles = await Promise.all(files.map(async (f) => { const b = await sharp(f).resize({ height: H }).png().toBuffer(); return { b, w: (await sharp(b).metadata()).width! }; }));
const W = tiles.reduce((a, t) => a + t.w + 8, 0);
let x = 0;
await sharp({ create: { width: W, height: H, channels: 3, background: "#ffffff" } }).composite(tiles.map((t) => { const c = { input: t.b, left: x, top: 0 }; x += t.w + 8; return c; })).png().toFile(out);
