// One-off: delete a working-copy zone and mark the story's draft changed. usage: STORY_ID INSTANCE_ID
import "dotenv/config";
import { getDb } from "../src/db/client";
import { deleteInstance } from "../src/server/scenes";
import { touchDraft } from "../src/stories/versions";
const [storyId, id] = process.argv.slice(2) as [string, string];
const db = await getDb();
await deleteInstance(db, id);
await touchDraft(db, storyId);
console.log("deleted", id);
process.exit(0);
