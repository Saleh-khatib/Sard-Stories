// One-off: mark a story's working copy as changed (after editing its files directly) so it can be published.
import "dotenv/config";
import { getDb } from "../src/db/client";
import { touchDraft } from "../src/stories/versions";
await touchDraft(await getDb(), process.argv[2]!);
console.log("draft started");
