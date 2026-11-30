/* eslint-disable @typescript-eslint/no-explicit-any -- one-off script */
// One-off: draw head boxes with their index on whole pages, tiled (for reviewing head tags).
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { createClient } from "@libsql/client";
const [matchFile, out, ...pagesArg] = process.argv.slice(2) as string[];
const rows = JSON.parse(readFileSync(matchFile!, "utf8")) as { id: string; page: number }[];
const db = createClient({ url: "file:storage/app.sqlite" });
const W = 600, tiles = [];
for (const pn of pagesArg.map(Number)) {
  const mine = rows.map((r, i) => ({ ...r, i })).filter((r) => r.page === pn);
  const p = (await db.execute({ sql: "select image_path, width, height from story_pages where story_id=? and number=?", args: ["dana-and-the-stolen-christmas-st-de863f", pn] })).rows[0] as any;
  const s = W / Number(p.width), H = Math.round(Number(p.height) * s);
  let svg = `<svg width="${W}" height="${H}"><text x="8" y="28" font-size="24" fill="#ff0" stroke="#000" font-family="Helvetica">p${pn}</text>`;
  for (const r of mine) {
    const b = JSON.parse(((await db.execute({ sql: "select box from head_detections where id=?", args: [r.id] })).rows[0] as any).box) as number[];
    svg += `<rect x="${b[0]! * s}" y="${b[1]! * s}" width="${(b[2]! - b[0]!) * s}" height="${(b[3]! - b[1]!) * s}" fill="none" stroke="#0f0" stroke-width="3"/><text x="${b[0]! * s + 4}" y="${b[1]! * s + 22}" font-size="22" fill="#0f0" stroke="#000" font-family="Helvetica">#${r.i}</text>`;
  }
  tiles.push(await sharp(String(p.image_path)).resize(W, H).composite([{ input: Buffer.from(svg + "</svg>") }]).png().toBuffer());
}
const cols = 3, H = W;
await sharp({ create: { width: cols * W, height: Math.ceil(tiles.length / cols) * H, channels: 3, background: "#333" } }).composite(tiles.map((t, k) => ({ input: t, left: (k % cols) * W, top: Math.floor(k / cols) * H }))).png().toFile(out!);
