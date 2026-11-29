// One-off: new settings version for the Ayah restart: 1 automatic retry (repair + best-attempt placement are schema defaults).
import "dotenv/config";
import { getDb } from "../src/db/client";
import { loadSettings, saveSettings } from "../src/settings/load";
const db = await getDb();
const cur = await loadSettings(db);
const values: Record<string, unknown> & typeof cur = { ...cur };
delete (values as { version?: number }).version;
const next = await saveSettings({ ...values, qa: { ...values.qa, maxAutoRetries: 1 } }, db, "Ayah restart: 1 retry, repair before retry, best attempt placed when flagged");
console.log(JSON.stringify({ version: next.version, maxAutoRetries: next.qa.maxAutoRetries, repairEnabled: next.qa.repairEnabled, repairBodySkin: next.qa.repairBodySkin, placeBestOnFlag: next.qa.placeBestOnFlag, candidates: next.generation.candidates }));
process.exit(0);
