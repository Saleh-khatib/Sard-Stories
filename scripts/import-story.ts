import "dotenv/config";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { getDb } from "../src/db/client";
import { createStory } from "../src/server/cast";

// Import a folder of page PNGs as a story: tsx scripts/import-story.ts "Name" storage/stories/world-cup/pages
const [name, dir] = [process.argv[2], process.argv[3]];
if (!name || !dir) throw new Error('usage: tsx scripts/import-story.ts "Story name" <pages folder>');
const files = (await readdir(dir)).filter((f) => f.endsWith(".png") && !f.endsWith("-2.png"));
const pages = await Promise.all(files.map(async (f) => ({ number: Number(/\d+/.exec(f)?.[0]), data: await readFile(join(dir, f)) })));
pages.sort((a, b) => a.number - b.number);
console.log(await createStory(await getDb(), { name, pages }));
