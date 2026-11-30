// One-off: Shahm's edits to the "World Cup Dream · Barcelona" working copy (a copy of World Cup Dream v19).
//  1. The 8 small no-character pages get the upscaled pictures v19 uses (out/dpi-fix/esr2), text boxes scaled to match.
//  2. Page 14 says "the Barcelona academy".
//  3. Every shirt number reads 1.
//  4. The Sister (added for one order) is removed: her cast entry and her one added-person zone.
// Checks everything first; changes nothing if a check fails. usage: tmp-shahm-story.ts STORY_ID
import { execSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import sharp from "sharp";

const storyId = process.argv[2]!;
const DB = "storage/app.sqlite";
const esc = (s: string) => s.replace(/'/g, "''");
const q = (sql: string) => execSync(`sqlite3 -separator '|' ${DB} "${sql}"`).toString().trim().split("\n").filter(Boolean).map((l) => l.split("|"));
const run = (sql: string) => execSync(`sqlite3 ${DB}`, { input: `begin;\n${sql}\ncommit;\n` });
const hash = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");

const BIG = [6, 10, 14, 30, 36, 38, 42, 62];
const OLD14 = "They took {saleh} to a football academy,\nwhere coaches welcomed {saleh.him} kindly.";
const NEW14 = "They took {saleh} to the Barcelona academy,\nwhere coaches welcomed {saleh.him} kindly.";

// --- checks
const sql: string[] = [];
for (const n of BIG) {
  const [[pageId, img, w, h]] = q(`select id, image_path, width, height from story_pages where story_id='${storyId}' and number=${n}`) as [[string, string, string, string]];
  const name = basename(img);
  if (hash(img) !== hash(`out/dpi-fix/in/${name}`)) throw new Error(`p${n}: copy's picture is not the small v19 one`);
  const m = await sharp(`out/dpi-fix/esr2/${name}`).metadata();
  const k = m.width! / +w;
  if (k <= 1 || Math.abs(m.height! / +h - k) > 0.002) throw new Error(`p${n}: bad size ${m.width}x${m.height}`);
  if (q(`select count(*) from scenes where story_page_id='${pageId}' and story_version_id is null`)[0]![0] !== "0") throw new Error(`p${n}: has a scene`);
  for (const [tid, box] of q(`select id, box from story_texts where page_id='${pageId}' and box is not null`) as [string, string][]) {
    const b = JSON.parse(box) as { x: number; y: number; w: number; h: number };
    const nb = { x: Math.round(b.x * k), y: Math.round(b.y * k), w: Math.round(b.w * k), h: Math.round(b.h * k) };
    sql.push(`update story_texts set box='${JSON.stringify(nb)}' where id='${tid}';`);
  }
  sql.push(`update story_pages set width=${m.width}, height=${m.height} where id='${pageId}';`);
}
const t14 = q(`select t.id from story_texts t join story_pages p on p.id=t.page_id where t.story_id='${storyId}' and p.number=14`);
if (t14.length !== 1) throw new Error("p14: expected one text");
const cur14 = execSync(`sqlite3 ${DB} "select text from story_texts where id='${t14[0]![0]}'"`).toString().replace(/\n$/, "");
if (cur14 !== OLD14) throw new Error(`p14 text is not the expected one: ${JSON.stringify(cur14)}`);
sql.push(`update story_texts set text='${esc(NEW14)}' where id='${t14[0]![0]}';`);

const nums = q(`select i.id, i.original_words, i.new_words_template from instances i join scenes s on s.id=i.scene_id join story_pages p on p.id=s.story_page_id where p.story_id='${storyId}' and s.story_version_id is null and i.kind='art_text' and i.new_words_template glob '[0-9]*'`);
if (nums.length !== 12 || nums.some(([, , t]) => t !== "26")) throw new Error(`numbers: ${JSON.stringify(nums)}`);
sql.push(`update instances set new_words_template='1' where id in (${nums.map(([id]) => `'${id}'`).join(",")});`);

const [[sisId]] = q(`select id from cast_members where story_id='${storyId}' and tag='sister'`) as [[string]];
const sisZones = q(`select i.id, i.kind from instances i join scenes s on s.id=i.scene_id join story_pages p on p.id=s.story_page_id where p.story_id='${storyId}' and s.story_version_id is null and (i.slot_key='sister' or i.cast_id='${sisId}')`);
if (sisZones.length !== 1 || sisZones[0]![1] !== "added_person") throw new Error(`sister zones: ${JSON.stringify(sisZones)}`);
if (q(`select count(*) from cast_members where parent_id='${sisId}'`)[0]![0] !== "0") throw new Error("sister has ages");
sql.push(`delete from instances where id='${sisZones[0]![0]}';`);
sql.push(`update head_detections set cast_id=null where cast_id='${sisId}';`);
sql.push(`update head_detections set suggested_cast_id=null, suggested_score=null where suggested_cast_id='${sisId}';`);
sql.push(`delete from cast_members where id='${sisId}';`);

// --- apply
execSync(`sqlite3 ${DB} ".backup storage/app.sqlite.before-shahm-story.bak"`);
for (const n of BIG) {
  const [[img]] = q(`select image_path from story_pages where story_id='${storyId}' and number=${n}`) as [[string]];
  await copyFile(`out/dpi-fix/esr2/${basename(img)}`, img);
}
run(sql.join("\n"));
console.log(`pages ${BIG.length}, p14 text, numbers ${nums.length} -> 1, sister removed (zone ${sisZones[0]![0]})`);
