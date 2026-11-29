// One-off: add a character zone for the head at a point on a story page: SAM outline of that head (found in a panel
// crop), grown by GROW px and kept inside the panel. Opens the page's scene if needed. Use --dry to only write a preview.
// usage: STORY_ID PAGE_NO PANEL(l,t,w,h) POINT(x,y) GROW CAST_ID SLOT AGE VIEW [--dry]
import "dotenv/config";
import sharp from "sharp";
import { writeFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { storyPages } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { findHeads } from "../src/pipeline/sidecar";
import { distanceToZero, invert } from "../src/pipeline/maskops";
import { openStoryPage } from "../src/server/story-scenes";
import { saveInstance } from "../src/server/scenes";
const a = process.argv.slice(2);
const [storyId, pageNo, panelS, pointS, growS, castId, slot, age, view] = a as string[];
const dry = a.includes("--dry");
const [pl, pt, pw, ph] = panelS!.split(",").map(Number) as [number, number, number, number];
const [px, py] = pointS!.split(",").map(Number) as [number, number];
const db = await getDb();
const s = await loadSettings(db);
const [page] = await db.select().from(storyPages).where(and(eq(storyPages.storyId, storyId!), eq(storyPages.number, Number(pageNo))));
if (!page) throw new Error("page not found");
const crop = await sharp(page.imagePath).extract({ left: pl, top: pt, width: pw, height: ph }).removeAlpha().png().toBuffer();
const r = await findHeads({ ...s.masking, headGrowPct: 0 }, crop);
const h = r.heads.find((x) => px - pl >= x.box[0] && px - pl <= x.box[2] && py - pt >= x.box[1] && py - pt <= x.box[3]);
console.log(`${r.heads.length} heads in panel:`, r.heads.map((x) => x.box.join(",")).join(" | "));
if (!h) throw new Error("no head at that point");
const meta = await sharp(page.imagePath).metadata();
const W = meta.width!, H = meta.height!;
const tight = new Uint8Array(W * H);
for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) if (h.mask[y * pw + x]) tight[(y + pt) * W + x + pl] = 1;
const d = distanceToZero(invert(tight), W, H);
const zone = Buffer.alloc(W * H);
let n = 0;
for (let y = pt; y < pt + ph; y++) for (let x = pl; x < pl + pw; x++) { const i = y * W + x; if (d[i]! <= Number(growS)) { zone[i] = 255; n++; } }
const png = await sharp(zone, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer();
console.log(`head box ${h.box} -> zone ${n} px`);
await writeFile("out/order-test/review/new-zone.png", png);
if (dry) process.exit(0);
const opened = await openStoryPage(db, s, page.id);
const inst = await saveInstance(db, s, opened.sceneId, { kind: "character", slotKey: slot!, castId: castId!, ageStage: age as never, view: view as never }, png);
console.log("scene", opened.sceneId, "created", opened.created, "instance", JSON.stringify(inst).slice(0, 200));
process.exit(0);
