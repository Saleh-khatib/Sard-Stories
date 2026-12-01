// One-off: opens a draft of a story after its mask files were changed on disk (the editor does this when masks are saved in the app).
import { openDb } from "../src/db/client";
import { touchDraft } from "../src/stories/versions";
const { db } = openDb();
await touchDraft(db, process.argv[2]!, "claude");
process.exit(0);
