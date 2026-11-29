import sharp from "sharp";
const [out, ...ins] = process.argv.slice(2);
const t = await Promise.all(ins.map((p) => sharp(p).resize(600, 600, { fit: "contain", background: "#fff" }).png().toBuffer()));
await sharp({ create: { width: 615 * t.length, height: 600, channels: 3, background: "#fff" } }).composite(t.map((input, i) => ({ input, left: i * 615, top: 0 }))).png().toFile(out!);
