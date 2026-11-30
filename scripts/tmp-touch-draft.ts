// One-off: mark a story working copy as changed (after edits made outside the app), so it can be published. usage: STORY_ID
import "dotenv/config";
import { getDb } from "../src/db/client";
import { touchDraft } from "../src/stories/versions";
await touchDraft(await getDb(), process.argv[2]!);
console.log("draft started");
process.exit(0);
