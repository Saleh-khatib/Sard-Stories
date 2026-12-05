// Frees disk space in the storage root without changing any file the app uses.
//  1. For each order: delete the image files of attempts that were not chosen (records stay), and older book-v*.pdf.
//  2. Turn files with identical bytes (story versions, working scenes, unchanged order pages, PDF copies) into
//     copy-on-write clones of one another, so each set takes the space of one file.
// usage: tsx scripts/storage-reclaim.ts [--orders-only | --dedupe-only]
import "dotenv/config";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { getDb } from "../src/db/client";
import { bookPdfPath } from "../src/orders/pdf";
import { STORAGE_ROOT } from "../src/orders/service";
import { removeOlderPdfs, trimAttempts } from "../src/orders/trim";
import { dedupeByClone } from "../src/storage/dedupe";

const gb = (b: number) => `${(b / 1024 ** 3).toFixed(2)} GB`;
const args = process.argv.slice(2);
const db = await getDb();
if (!args.includes("--dedupe-only")) {
  for (const id of await readdir(join(STORAGE_ROOT, "orders"))) {
    const t = await trimAttempts(db, id);
    const pdf = await bookPdfPath(db, id).then((p) => removeOlderPdfs(p.path), () => ({ files: 0, bytes: 0 }));
    if (t.folders || pdf.files) console.log(`${id}: ${t.folders} rejected attempt folders (${gb(t.bytes)}), ${pdf.files} older PDFs (${gb(pdf.bytes)})`);
  }
}
if (!args.includes("--orders-only")) {
  const d = await dedupeByClone(STORAGE_ROOT, 256 * 1024, console.log);
  console.log(`identical files: ${d.groups} sets, ${d.cloned} duplicates turned into clones (${gb(d.bytes)})`);
}
process.exit(0);
