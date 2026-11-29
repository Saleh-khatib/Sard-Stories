// One-off: save the active Settings (with any new schema defaults) as a new version with a note.
import "dotenv/config";
import { getDb } from "../src/db/client";
import { loadSettings, saveSettings } from "../src/settings/load";
const db = await getDb();
const saved = await saveSettings(await loadSettings(db), db, process.argv[2]);
console.log("saved settings version", saved.version, "skinToneMatch", saved.masking.skinToneMatch);
process.exit(0);
