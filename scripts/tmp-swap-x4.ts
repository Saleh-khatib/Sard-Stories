// One-off: replace a story's draft 4x pages with a new set (same sizes), keeping the old ones as a backup.
// Updates both the story's pages-x4/ images and each draft scene's original-x4.png copy. Masks, heads and text boxes
// are in 4x pixels and stay valid because every new page must have exactly the old page's size (checked first).
// usage: tmp-swap-x4.ts STORY_ID NEW_DIR BACKUP_SUFFIX
import { execSync } from "node:child_process";
import { copyFile, mkdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import sharp from "sharp";

const [storyId, newDir, suffix] = process.argv.slice(2) as [string, string, string];
const q = (sql: string) => execSync(`sqlite3 -separator '|' storage/app.sqlite "${sql}"`).toString().trim().split("\n").filter(Boolean).map((l) => l.split("|"));
const pages = q(`select p.number, p.image_path, p.width, p.height, coalesce(s.original_path,'') from story_pages p left join scenes s on s.story_page_id=p.id and s.story_version_id is null where p.story_id='${storyId}' order by p.number`);

// Check everything before changing anything.
for (const [n, img, w, h] of pages) {
  const f = `${newDir}/${img!.split("/").pop()}`;
  if (!existsSync(f)) throw new Error(`page ${n}: missing ${f}`);
  const m = await sharp(f).metadata();
  if (m.width !== +w! || m.height !== +h!) throw new Error(`page ${n}: new ${m.width}x${m.height} != ${w}x${h}`);
}
const dir = pages[0]![1]!.split("/").slice(0, -1).join("/");
const backup = `${dir}-${suffix}`;
await mkdir(backup, { recursive: true });
let scenes = 0;
for (const [, img, , , scene] of pages) {
  const name = img!.split("/").pop()!;
  if (!existsSync(`${backup}/${name}`)) await copyFile(img!, `${backup}/${name}`);
  await copyFile(`${newDir}/${name}`, img!);
  if (scene) {
    const bak = scene.replace(/\.png$/, `-${suffix}.png`);
    if (!existsSync(bak)) await copyFile(scene, bak);
    await copyFile(`${newDir}/${name}`, scene);
    scenes++;
  }
}
console.log(`swapped ${pages.length} pages and ${scenes} scene images; old pages kept in ${backup} (${(await stat(backup)).isDirectory()})`);
// Previews are cached by file mtime/size, so they refresh by themselves.
