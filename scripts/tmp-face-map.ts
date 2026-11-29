// One-off: contact sheets of a story version's art pages with every swap zone (solid, coloured by character) and every
// detected head (dashed, numbered; tag shown when tagged), so the author can correct the face setup.
import { execSync } from "node:child_process";
import sharp from "sharp";
const [S, V, out = "out/order-test/review/facemap"] = process.argv.slice(2) as [string, string, string?];
const q = (sql: string) => execSync(`sqlite3 -separator '\t' storage/app.sqlite "${sql}"`).toString().trim().split("\n").filter(Boolean).map((l) => l.split("\t"));
const COL: Record<string, string> = { saleh: "#00c2ff", mum: "#ff3da8", dad: "#ffb000", sister: "#7dff4a" };
const pages = q(`select p.id, p.number, p.width from story_pages p where p.story_id='${S}' order by p.number`);
const tiles: { n: number; png: Buffer }[] = [];
const T = 620;
for (const [pid, num, pw] of pages) {
  const sid = `${S}-v${V}-p${num}`;
  const sc = q(`select original_path, width, height from scenes where id='${sid}'`)[0];
  const heads = q(`select h.box, ifnull(c.tag,''), ifnull(c.age_years,'') from head_detections h left join cast_members c on c.id=h.cast_id where h.page_id='${pid}' order by h.box`);
  const zones = q(`select i.slot_key, i.age_stage, i.view, i.kind, i.mask_path, ifnull(i.original_words,'') from instances i join scenes s on s.id=i.scene_id where s.story_page_id='${pid}' and s.story_version_id is null order by i.sort_order`);
  if (!sc || (!heads.length && !zones.length)) continue;
  const [path, w, h] = [sc[0]!, Number(sc[1]), Number(sc[2])];
  const k = T / w, kh = (w / Number(pw)) * k;
  let svg = "";
  for (const [i, [box, tag, age]] of heads.entries()) {
    const [x1, y1, x2, y2] = JSON.parse(box!).map((v: number) => v * kh);
    const c = tag ? COL[tag.replace(/\d+$/, "")] ?? "#fff" : "#ffffff";
    svg += `<rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}" fill="none" stroke="${c}" stroke-width="2" stroke-dasharray="5 3"/><rect x="${x1}" y="${y1 - 15}" width="${tag ? 70 : 22}" height="15" fill="#000a"/><text x="${x1 + 3}" y="${y1 - 3}" font-size="12" font-family="Arial" fill="${c}">#${i + 1}${tag ? " " + tag + (age ? "" : "") : ""}</text>`;
  }
  for (const [slot, age, view, kind, mask, words] of zones) {
    const { info, data } = await sharp(mask!).greyscale().resize(T, Math.round(h * k)).raw().toBuffer({ resolveWithObject: true });
    let x1 = 1e9, y1 = 1e9, x2 = -1, y2 = -1;
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[y * info.width + x]! > 127) { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); }
    if (x2 < 0) continue;
    const c = kind === "art_text" ? "#ffe600" : COL[slot!] ?? "#fff";
    const label = kind === "art_text" ? `TEXT "${words}"` : `${slot} ${age} ${view}${kind === "added_person" ? " +ADD" : ""}`;
    svg += `<rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}" fill="none" stroke="${c}" stroke-width="3"/><rect x="${x1}" y="${y2}" width="${label.length * 7 + 6}" height="16" fill="${c}"/><text x="${x1 + 3}" y="${y2 + 12}" font-size="12" font-weight="bold" font-family="Arial" fill="#000">${label}</text>`;
  }
  const th = Math.round(h * k);
  const head = `<rect width="${T}" height="28" fill="#000c"/><text x="8" y="20" font-size="18" font-weight="bold" font-family="Arial" fill="#fff">Page ${num}  ·  ${zones.filter((z) => z[3] !== "art_text").length} zones · ${heads.length} heads found</text>`;
  const png = await sharp(path).resize(T, th).composite([{ input: Buffer.from(`<svg width="${T}" height="${th}">${svg}${head}</svg>`) }]).png().toBuffer();
  tiles.push({ n: Number(num), png });
}
const per = 9, cols = 3;
for (let s = 0; s < tiles.length; s += per) {
  const set = tiles.slice(s, s + per);
  const rows = Math.ceil(set.length / cols);
  const hs = await Promise.all(set.map(async (t) => (await sharp(t.png).metadata()).height!));
  const rowH = Array.from({ length: rows }, (_, r) => Math.max(...hs.slice(r * cols, r * cols + cols)));
  const comps = set.map((t, i) => ({ input: t.png, left: (i % cols) * (T + 10), top: rowH.slice(0, Math.floor(i / cols)).reduce((a, b) => a + b + 10, 0) }));
  const file = `${out}-${String(set[0]!.n).padStart(2, "0")}-${String(set.at(-1)!.n).padStart(2, "0")}.png`;
  await sharp({ create: { width: cols * (T + 10), height: rowH.reduce((a, b) => a + b + 10, 0), channels: 3, background: "#222" } }).composite(comps).png().toFile(file);
  console.log(file);
}
