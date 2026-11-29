import "dotenv/config"; import { getDb } from "../src/db/client"; import { loadSettings } from "../src/settings/load";
const s = await loadSettings(await getDb());
console.log(JSON.stringify({ models: { ...s.models, prices: Object.keys(s.models.prices) }, personGeneration: s.generation.personGeneration, temp: s.generation.temperature }, null, 1));
process.exit(0);
