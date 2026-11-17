import "dotenv/config";
// Clear every tag, character and tuning from a story (keeps the detections): tsx scripts/cast-reset.ts "World Cup"
const base = "http://localhost:3000";
const j = async (u: string, init?: RequestInit) => (await fetch(base + u, init)).json();
const sid = (await j("/api/stories")).stories.find((s: { name: string }) => s.name.includes(process.argv[2] ?? "")).id;
const d = await j(`/api/stories/${sid}`);
await j(`/api/stories/${sid}/heads`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ headIds: d.heads.map((h: { id: string }) => h.id), castId: null, ignored: false }) });
for (const c of d.cast) await j(`/api/stories/${sid}/cast/${c.id}`, { method: "DELETE" });
await j(`/api/stories/${sid}/tune`, { method: "DELETE" });
console.log("reset", d.heads.length, "heads,", d.cast.length, "characters");
