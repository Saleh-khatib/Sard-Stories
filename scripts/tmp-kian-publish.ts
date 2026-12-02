// One-off: publish the Dana story's text fixes as v4, then move Kian's order to v4 and leave p43 out of his book.
import "dotenv/config";
import { eq } from "drizzle-orm";
import { getDb } from "../src/db/client";
import { orders } from "../src/db/schema";
import { loadSettings } from "../src/settings/load";
import { publish, PublishBlocked } from "../src/stories/versions";
const sid = "dana-and-the-stolen-christmas-st-de863f";
const db = await getDb();
try {
  const { version } = await publish({ db, settings: await loadSettings(db) }, sid, "Text fixes: p21 title was two overlapping blocks (now one line); p47 'High above them…' and 'Its hands stood still…' overlapped (now one block of two lines)");
  console.log("published v" + version);
  await db.update(orders).set({ storyVersion: version, hiddenPages: [43] }).where(eq(orders.id, "ord-e742d43c"));
  console.log("Kian's order on v" + version + ", p43 hidden");
} catch (e) {
  if (e instanceof PublishBlocked) console.log(JSON.stringify(e.problems, null, 1)); else throw e;
}
process.exit(0);
