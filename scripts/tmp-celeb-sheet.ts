// One-off: original crop vs each model output per person, as one JPEG (review only). usage: TAG OUT
import sharp from "sharp";
const [tag, out] = process.argv.slice(2) as [string, string];
const T = 600, rows = ["messi", "ronaldo"], cols = ["crop", `${tag}-gemini-3-pro-image`, `${tag}-gemini-3.1-flash-image`];
const tiles = [];
for (const [r, who] of rows.entries()) for (const [c, k] of cols.entries()) {
  const f = k === "crop" ? `out/celeb-test/${who}-crop.png` : `out/celeb-test/${who}-${k}.png`;
  tiles.push({ input: await sharp(f).resize(T, T, { fit: "fill" }).png().toBuffer(), left: c * T, top: r * T });
}
await sharp({ create: { width: T * 3, height: T * 2, channels: 3, background: "#fff" } }).composite(tiles).jpeg({ quality: 85 }).toFile(out);
