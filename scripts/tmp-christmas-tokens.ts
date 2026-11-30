/* eslint-disable @typescript-eslint/no-explicit-any -- one-off script */
import { createClient } from "@libsql/client";
import { renderTokens } from "/Users/saleh-jor17/Desktop/Saleh/Sard/Sard Stories/Sard-Stories/src/stories/tokens";
import { suggestTokens, applyTokens } from "/Users/saleh-jor17/Desktop/Saleh/Sard/Sard Stories/Sard-Stories/src/stories/suggest-tokens";
import { writeFileSync } from "node:fs";
const db = createClient({ url: "file:storage/app.sqlite" }); const q = async (sql: string, a: string) => (await db.execute({ sql, args: [a] })).rows as any[];
const OLD = "the-night-the-star-disappeared-a6d2b4", NEW = "dana-and-the-stolen-christmas-st-de863f";
const slots = { dana: { name: "Dana", gender: "girl" as const }, pip: { name: "Pip", gender: "boy" as const }, santa: { name: "Santa", gender: "boy" as const }, lordticktock: { name: "Lord Tick-Tock", gender: "boy" as const } };
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const old = await q("select text from story_texts where story_id=? and text like '%{%'", OLD);
const map = new Map(old.map((o) => [norm(renderTokens(o.text, slots)), o.text]));
const neu = await q("select t.id, t.page_id, t.style, t.text, t.plain_names, p.number from story_texts t join story_pages p on p.id=t.page_id where t.story_id=? order by p.number, t.sort_order", NEW);
const cast = [{ tag: "dana", name: "Dana", gender: "girl" as const, role: "main" as const }, { tag: "pip", name: "Pip", gender: "boy" as const, personalise: "never" as const }, { tag: "santa", name: "Santa", gender: "boy" as const, personalise: "never" as const }, { tag: "lordticktock", name: "Lord Tick-Tock", gender: "boy" as const, personalise: "never" as const }];
const sugg = suggestTokens(neu.map((t) => ({ id: t.id, text: t.text, style: t.style, plainNames: JSON.parse(t.plain_names ?? "[]") })), cast).filter((s) => s.tag === "dana");
const plan: any[] = [];
for (const t of neu) {
  const reuse = map.get(norm(t.text));
  const mine = sugg.filter((s) => s.textId === t.id);
  const auto = applyTokens(t.text, mine.filter((s) => s.sure).map((s) => ({ start: s.start, end: s.end, token: s.options[0]!.token })));
  const unsure = mine.filter((s) => !s.sure).map((s) => `${s.word}→${s.options.map((o) => o.token).join("/")} (${s.why ?? ""})`);
  if (!mine.length && !reuse) continue;
  plan.push({ id: t.id, pageId: t.page_id, style: t.style, page: t.number, from: t.text, reuse: reuse ?? null, auto, unsure });
}
writeFileSync(process.argv[2]!, JSON.stringify(plan, null, 1));
for (const p of plan) console.log(`p${p.page} ${p.reuse ? (p.reuse === p.auto ? "SAME" : "REUSE") : "AUTO"} | ${JSON.stringify(p.from).slice(0, 90)}\n     -> ${JSON.stringify(p.reuse ?? p.auto).slice(0, 110)}${p.unsure.length ? "\n     ?? " + p.unsure.join("; ") : ""}${p.reuse && p.reuse !== p.auto ? "\n     auto: " + JSON.stringify(p.auto).slice(0, 110) : ""}`);
