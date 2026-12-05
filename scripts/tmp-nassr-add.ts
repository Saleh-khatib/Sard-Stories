// One-off: Al Nassr Dream to 42 pages. World Cup p53 (teammate scores the equaliser) and p57 (89:00, the build-up pass to
// the hero) come in with their text pages p54 and p58, zones and texts, after Al Nassr p28 and p30. The new pages get
// their own image files so nothing existing is overwritten; every file reaches the loader as a temp copy.
// usage: tmp-nassr-add.ts TMP_DIR
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { storyPages } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { buildWorkingSnapshot } from "../src/stories/snapshot";
import { loadIntoWorking } from "../src/stories/versions";

const A = "al-nassr-dream-1d4bd5", W = "world-cup-dream-68e198";
const tmp = process.argv[2]!;
await mkdir(tmp, { recursive: true });
const db = await getDb();
const settings = await loadSettings(db);
const ctx = { db, settings, actor: "claude (Al Nassr 42 pages)" };
const th = settings.masking.maskThreshold;
const a = await buildWorkingSnapshot(db, A, th), w = await buildWorkingSnapshot(db, W, th);
if (a.snapshot.pages.length !== 38) throw new Error(`Al Nassr has ${a.snapshot.pages.length} pages`);

const src = new Map<string, string>();
let k = 0;
const temp = async (key: string, path: string) => { const t = join(tmp, `${k++}.png`); await copyFile(path, t); src.set(key, t); return key; };

const pages: typeof a.snapshot.pages = [];
for (const p of a.snapshot.pages) pages.push({ ...p, image: await temp(`A/${p.image}`, a.files[p.image]!) });
const zones = [];
for (const z of a.snapshot.zones) zones.push({ ...z, mask: await temp(`A/${z.mask}`, a.files[z.mask]!) });
const texts = [...a.snapshot.texts];

const castMap = new Map(w.snapshot.characters.map((c) => [c.id, a.snapshot.characters.find((x) => x.tag === c.tag)!.id]));
const newPages: { after: number; id: string }[] = [];
for (const [wn, after] of [[53, 28], [54, 28.5], [57, 30], [58, 30.5]] as const) {
  const p = w.snapshot.pages.find((x) => x.number === wn)!;
  const id = `${A}-pwc${wn}`;
  const imagePath = `storage/stories/${A}/pages/wc${String(wn).padStart(3, "0")}.png`;
  await copyFile(w.files[p.image]!, imagePath);
  await db.insert(storyPages).values({ id, storyId: A, number: 900 + wn, imagePath, width: p.width, height: p.height, noCharacters: p.noCharacters, layout: p.layout });
  pages.push({ ...p, id, image: await temp(`W/${p.image}`, w.files[p.image]!) });
  newPages.push({ after, id });
  for (const z of w.snapshot.zones.filter((x) => x.pageId === p.id)) {
    const zid = `inst-${randomBytes(4).toString("hex")}`;
    zones.push({ ...z, id: zid, pageId: id, characterId: z.characterId ? castMap.get(z.characterId)! : null,
      newWordsTemplate: z.newWordsTemplate === "26" ? "9" : z.newWordsTemplate, mask: await temp(`W/${zid}`, w.files[z.mask]!) });
  }
  for (const t of w.snapshot.texts.filter((x) => x.pageId === p.id)) texts.push({ ...t, id: `text-${randomBytes(4).toString("hex")}`, pageId: id });
}
// Order: Al Nassr pages by number, the new ones slotted in after p28 and p30.
const pos = (p: (typeof pages)[number]) => newPages.find((n) => n.id === p.id)?.after ?? p.number;
pages.sort((x, y) => pos(x) - pos(y) || (x.id < y.id ? -1 : 1));
pages.forEach((p, i) => (p.number = i + 1));

const T: Record<number, string> = {
  30: "In the 72nd minute, Cristiano scored the equalizer.\nThe whole stadium jumped and roared.",
  32: "Then the coach looked at {saleh}\nand said, “{saleh}, you’re in.”",
  34: "In the 89th minute, Cristiano ran down the wing\nand passed the ball to {saleh}.",
  36: "{saleh} struck a perfect volley into the corner.\nGOAL! The stadium erupted.",
};
for (const [n, text] of Object.entries(T)) {
  const pid = pages.find((p) => p.number === +n)!.id;
  const ts = texts.filter((t) => t.pageId === pid);
  if (ts.length !== 1) throw new Error(`p${n}: ${ts.length} texts`);
  ts[0]!.text = text;
}
await loadIntoWorking(ctx as never, A, { ...a.snapshot, pages, zones, texts }, (rel) => { const s = src.get(rel); if (!s) throw new Error(`no source ${rel}`); return s; });
const after = await db.select().from(storyPages).where(eq(storyPages.storyId, A)).orderBy(storyPages.number);
console.log(after.length, after.filter((p) => p.number >= 27 && p.number <= 37).map((p) => `${p.number}:${p.imagePath.split("/").pop()}`).join(" "));
process.exit(0);
