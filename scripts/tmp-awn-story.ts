// One-off: make the "Barcelona · Shahm family" copy into the base for Shahm's brother Awn.
//  1. Every page Shahm's order painted becomes the copy's picture (Shahm's finished page, with Mom and Dad already in it).
//  2. Art text now starts from what Shahm's pages show (SHAHM, 1, ...), and every shirt number becomes 9.
//  3. Page 61's board gets its zone back (it shows 1 now; it must show 9).
// Mom/Dad keep their zones; an order without their profiles leaves them as painted. Checks first, backs up the DB.
// usage: tmp-awn-story.ts NEW_STORY_ID SHAHM_ORDER_ID
import { execSync } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const [storyId, orderId] = process.argv.slice(2) as [string, string];
const DB = "storage/app.sqlite";
const esc = (s: string) => s.replace(/'/g, "''");
const q = (sql: string) => execSync(`sqlite3 -separator '|' ${DB} "${sql}"`).toString().trim().split("\n").filter(Boolean).map((l) => l.split("|"));

// --- 1. pictures
const results = q(`select substr(r.scene_id, instr(r.scene_id,'-v2-p')+5), r.path from scene_results r where r.order_id='${orderId}' and r.scene_id like '%-v2-p%' and r.status='done' and r.id=(select max(id) from scene_results x where x.order_id=r.order_id and x.scene_id=r.scene_id)`);
if (results.length !== 32) throw new Error(`expected 32 finished pages, got ${results.length}`);
const copies: [string, string][] = [];
const sql: string[] = [];
for (const [num, path] of results as [string, string][]) {
  const rows = q(`select p.image_path, s.original_path, p.width, p.height from story_pages p join scenes s on s.story_page_id=p.id and s.story_version_id is null where p.story_id='${storyId}' and p.number=${num}`);
  if (rows.length !== 1) throw new Error(`p${num}: ${rows.length} working scenes`);
  const [img, orig, w, h] = rows[0] as [string, string, string, string];
  const m = await sharp(path).metadata();
  if (m.width !== +w || m.height !== +h || m.format !== "png") throw new Error(`p${num}: ${m.width}x${m.height} ${m.format} vs ${w}x${h}`);
  copies.push([path, img], [path, orig]);
}

// --- 2. art text
const zones = q(`select i.id, p.number, i.original_words, i.new_words_template from instances i join scenes s on s.id=i.scene_id join story_pages p on p.id=s.story_page_id where p.story_id='${storyId}' and s.story_version_id is null and i.kind='art_text'`);
const shown: Record<string, string> = { "SALEH’S": "SHAHM’S", "SALEH": "SHAHM", "Saleh Al-Khatib": "Shahm", "Keep going, Saleh.": "Keep going, Shahm." };
for (const [id, num, words, tpl] of zones as [string, string, string, string][]) {
  if (tpl === "1") sql.push(`update instances set original_words='1', new_words_template='9' where id='${id}';`);
  else if (shown[words]) sql.push(`update instances set original_words='${esc(shown[words]!)}' where id='${id}';`);
  else throw new Error(`p${num} ${id}: unexpected art text ${words} -> ${tpl}`);
}

// --- 3. the board on page 61
const [[scene61, dir61]] = q(`select s.id, s.original_path from scenes s join story_pages p on p.id=s.story_page_id where p.story_id='${storyId}' and p.number=61 and s.story_version_id is null`) as [[string, string]];
const boardMaskSrc = "storage/stories/world-cup-dream-barcelona-bb098a/versions/v1/assets/masks/inst-b5c704d2.png";
const boardId = `inst-awnb${Date.now().toString(16).slice(-4)}`;
const boardMask = join(dir61.replace(/original\.png$/, ""), "masks", `${boardId}.png`);
const [[maxSort]] = q(`select coalesce(max(sort_order),0) from instances where scene_id='${scene61}'`) as [[string]];
sql.push(`insert into instances (id, scene_id, kind, slot_key, age_stage, view, mask_path, original_words, new_words_template, sort_order, visible_features) values ('${boardId}','${scene61}','art_text','saleh','teen','front','${boardMask}','1','9',${+maxSort + 1},'{"face":true,"hair":true,"neck":true,"ears":true}');`);

// --- apply
execSync(`sqlite3 ${DB} ".backup storage/app.sqlite.before-awn-story.bak"`);
for (const [from, to] of copies) await copyFile(from, to);
await copyFile(boardMaskSrc, boardMask);
execSync(`sqlite3 ${DB}`, { input: `begin;\n${sql.join("\n")}\ncommit;\n` });
console.log(`pictures ${copies.length / 2}, art text ${zones.length} (numbers -> 9), board zone ${boardId}`);
process.exit(0);
