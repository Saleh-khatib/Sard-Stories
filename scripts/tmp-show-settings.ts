import "dotenv/config";
import { getDb } from "../src/db/client";
import { loadSettings } from "../src/settings/load";
const s = await loadSettings(await getDb());
const keys = process.argv.slice(2);
const pick = (o: unknown, path: string) => path.split(".").reduce<unknown>((a, k) => (a as Record<string, unknown> | undefined)?.[k], o);
for (const k of keys) console.log(`== ${k}\n` + JSON.stringify(pick(s, k), null, 1));
process.exit(0);
