import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { openMemoryDb } from "../src/db/client";
import { castMembers, instances, storyTexts } from "../src/db/schema";
import { M1SettingsSchema } from "../src/settings/schema";
import { addCast, removeCast, updateCast } from "../src/server/cast";
import { saveInstance } from "../src/server/scenes";
import { openStoryPage } from "../src/server/story-scenes";
import { longestNameFor, previewGender, renamable, textCharacter } from "../src/stories/characters";
import { compareVersions } from "../src/stories/compare-server";
import { addPages, applyTextEdits, saveText } from "../src/stories/content";
import { draftView } from "../src/stories/library";
import { findNames, genderedToken, renameSlot, renderTokens, tokeniseHit, tokenProblems } from "../src/stories/tokens";
import { applyTokens, plainOf, suggestTokens } from "../src/stories/suggest-tokens";
import { publishCheck } from "../src/stories/validate";
import { createDraftStory, getVersion, publish, type Ctx } from "../src/stories/versions";

const settings = { ...M1SettingsSchema.parse({}), version: 1 };
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#888888" } }).png().toBuffer();

async function story() {
  const db = await openMemoryDb();
  const root = await mkdtemp(join(tmpdir(), "chars-"));
  const ctx: Ctx = { db, settings, root };
  const s = await createDraftStory(ctx, "Star Door");
  const [p1, p2] = await addPages(ctx, s.id, [{ name: "a.png", data: await png(40, 30) }, { name: "b.png", data: await png(40, 30) }]);
  return { db, ctx, root, id: s.id, p1: p1!, p2: p2! };
}

describe("character tokens", () => {
  it("moves every token of a character to a new tag, keeping capitals", () => {
    expect(renameSlot("{hero} and {HERO}, {hero.His} {hero:son|daughter}; {Hero} {friend1} {heroine}", "hero", "dana"))
      .toBe("{dana} and {DANA}, {dana.His} {dana:son|daughter}; {dana} {friend1} {heroine}");
  });

  it("finds a character's name written as plain words, never inside a token, and turns it into the token", () => {
    const cast = [{ tag: "dana", name: "Dana" }, { tag: "dad", name: "Dad" }];
    const text = "Dana ran to DANA's door. {dana} and Danasaur. Dad said “Dana!”";
    const hits = findNames(text, cast);
    expect(hits.map((h) => [h.word, h.token])).toEqual([["Dana", "{dana}"], ["DANA", "{DANA}"], ["Dad", "{dad}"], ["Dana", "{dana}"]]);
    expect(tokeniseHit(text, hits[1]!)).toBe("Dana ran to {DANA}'s door. {dana} and Danasaur. Dad said “Dana!”");
    // Confirmed as someone else: skipped.
    expect(findNames("Designed by Dana Jarrah", cast, ["Dana"])).toEqual([]);
    // Names of more than one word, with any spacing.
    expect(findNames("Grandma  Rose smiled", [{ tag: "gran", name: "Grandma Rose" }]).map((h) => h.word)).toEqual(["Grandma  Rose"]);
  });

  it("checks gendered words against the genders orders may pick, and points an age's tag to its character", () => {
    expect(tokenProblems("{hero:son|}", ["hero"]).map((p) => p.message)).toEqual(["{hero:son|} has no girl form"]);
    expect(tokenProblems("{hero:son|}", ["hero"], { allowed: { hero: ["boy"] } })).toEqual([]);
    expect(tokenProblems("{dana16.he}", ["dana"], { ages: { dana16: "dana" } }).map((p) => p.message)).toEqual(["{dana16} is an age of a character: use {dana}, the text is the same at every age"]);
    expect(genderedToken("dana", "his|son}", "her{")).toBe("{dana:hisson|her}");
  });

  it("previews with the gender as drawn when orders may pick it, and the longest name cut to the character's limit", () => {
    expect(previewGender({ gender: "girl", allowedGenders: ["boy", "girl"] })).toBe("girl");
    expect(previewGender({ gender: "girl", allowedGenders: ["boy"] })).toBe("boy");
    expect(longestNameFor("Christopherson", { nameMaxLength: 8 })).toBe("Christop");
    expect(longestNameFor("Christopherson", { nameMaxLength: null })).toBe("Christopherson");
    expect(textCharacter({ id: "a", name: "Dana", tag: "dana", role: "main", gender: null, allowedGenders: [], nameMaxLength: null, personalise: "never" }))
      .toMatchObject({ personalise: "required", allowedGenders: ["boy", "girl"] });
    expect(renderTokens("{dana} {DANA}", { dana: { name: longestNameFor("Christopherson", { nameMaxLength: 8 }), gender: "girl" } })).toBe("Christop CHRISTOP");
  });
});

describe("characters as the text's variables", () => {
  it("renames a tag everywhere the working copy uses it: text, Arabic text, art words and zones", async () => {
    const { db, ctx, root, id, p1, p2 } = await story();
    const hero = await addCast(db, id, { name: "Dana", role: "main" });
    const friend = await addCast(db, id, { name: "Pip", role: "secondary" });
    await saveText(ctx, id, { pageId: p1.id, style: "Narration", text: "{dana} met {pip}. {DANA} smiled at {pip.him}.", textAr: "{dana:ذهب|ذهبت} {dana}" });
    const opened = await openStoryPage(db, settings, p2.id, root);
    const m = Buffer.alloc(40 * 30).fill(255);
    const zone = await saveInstance(db, settings, opened.sceneId, { kind: "art_text", slotKey: "dana", castId: hero.id, originalWords: "DANA 26", newWordsTemplate: "{DANA} 26" }, await sharp(m, { raw: { width: 40, height: 30, channels: 1 } }).png().toBuffer(), root);

    await updateCast(db, hero.id, { tag: "Hero" });
    const [t] = await db.select().from(storyTexts).where(eq(storyTexts.storyId, id));
    expect([t!.text, t!.textAr]).toEqual(["{hero} met {pip}. {HERO} smiled at {pip.him}.", "{hero:ذهب|ذهبت} {hero}"]);
    const [z] = await db.select().from(instances).where(eq(instances.id, zone.id));
    expect([z!.slotKey, z!.newWordsTemplate]).toEqual(["hero", "{HERO} 26"]);
    expect((await publishCheck(db, id, settings.stories)).problems.filter((p) => p.code === "bad-token")).toEqual([]);

    // A tag must be usable as a token.
    await expect(updateCast(db, friend.id, { tag: "1pip" })).rejects.toThrow(/starts with a letter/);
  });

  it("will not remove a character the text still names", async () => {
    const { db, ctx, id, p1, p2 } = await story();
    await addCast(db, id, { name: "Dana", role: "main" });
    const pip = await addCast(db, id, { name: "Pip", role: "secondary" });
    await saveText(ctx, id, { pageId: p2.id, style: "Narration", text: "{pip.He} hid." });
    await saveText(ctx, id, { pageId: p1.id, style: "Narration", text: "Then {pip} came." });
    await expect(removeCast(db, pip.id)).rejects.toThrow("Pip is still in the story text on pages 1, 2. Take {pip} out of that text first.");
    for (const t of await db.select().from(storyTexts).where(eq(storyTexts.storyId, id))) await saveText(ctx, id, { id: t.id, pageId: t.pageId, style: t.style, text: "No one." });
    await removeCast(db, pip.id);
    expect((await db.select().from(castMembers).where(eq(castMembers.storyId, id))).map((c) => c.name)).toEqual(["Dana"]);
  });

  it("stores gender, allowed genders, a name limit and the personalise rule on persons only", async () => {
    const { db, id } = await story();
    const dana = await addCast(db, id, { name: "Dana", role: "main" });
    const dad = await addCast(db, id, { name: "Dad", role: "secondary" });
    const age = await addCast(db, id, { name: "Dana at 16", parentId: dana.id, ageYears: 16 });
    await updateCast(db, dana.id, { gender: "girl", allowedGenders: ["girl"], nameMaxLength: 10 });
    await updateCast(db, dad.id, { gender: "boy", personalise: "never" });
    await expect(updateCast(db, dana.id, { allowedGenders: [] })).rejects.toThrow(/at least one gender/);
    await expect(updateCast(db, age.id, { gender: "girl" })).rejects.toThrow(/on the character, not on one of its ages/);
    await expect(updateCast(db, dana.id, { nameMaxLength: 0 })).rejects.toThrow(/name limit/);
    const view = await draftView(db, id);
    expect(view.characters.map((c) => [c.tag, c.gender, c.allowedGenders, c.nameMaxLength, c.personalise, c.ages.map((a) => a.tag)])).toEqual([
      ["dana", "girl", ["girl"], 10, "required", ["dana16"]],
      ["dad", "boy", ["boy", "girl"], null, "never", []],
    ]);
  });

  it("warns about names left as plain words and characters with no gender, and keeps it all in versions", async () => {
    const { db, ctx, id, p1, p2 } = await story();
    const dana = await addCast(db, id, { name: "Dana", role: "main" });
    const pip = await addCast(db, id, { name: "Pip", role: "secondary" });
    await addCast(db, id, { name: "Dana at 16", parentId: dana.id, ageYears: 16 });
    const credit = await saveText(ctx, id, { pageId: p1.id, style: "Credit", text: "Designed by Dana Jarrah" });
    await saveText(ctx, id, { pageId: p2.id, style: "Narration", text: "Dana and {pip} ran. {dana16} {pip:son|}" });

    const check = await publishCheck(db, id, settings.stories);
    expect(check.warnings).toContain("Dana is written as plain words on pages 1, 2, so it will not change with the child. Make it {dana}, or mark it as someone else.");
    expect(check.warnings).toContain("Pip: say whether the character is drawn as a boy or a girl, so the text reads right when an order keeps them as drawn.");
    expect(check.warnings.some((w) => w.startsWith("Dana:"))).toBe(false); // the main character is always personalised
    expect(check.problems.filter((p) => p.code === "bad-token").map((p) => p.message)).toEqual([
      "Page 2 text: {dana16} is an age of a character: use {dana}, the text is the same at every age.",
      "Page 2 text: {pip:son|} has no girl form.",
    ]);

    // The credit is someone else; Pip is drawn as a boy and only boys may be picked.
    await saveText(ctx, id, { id: credit.id, pageId: p1.id, style: "Credit", text: credit.text, plainNames: ["Dana"] });
    await updateCast(db, pip.id, { gender: "boy", allowedGenders: ["boy"], nameMaxLength: 12, personalise: "optional" });
    const after = await publishCheck(db, id, settings.stories);
    expect(after.warnings).toContain("Dana is written as plain words on page 2, so it will not change with the child. Make it {dana}, or mark it as someone else.");
    expect(after.problems.map((p) => p.message)).not.toContain("Page 2 text: {pip:son|} has no girl form.");

    // Versions keep the variables and the confirmed plain names; compare reports a change.
    for (const t of await db.select().from(storyTexts).where(eq(storyTexts.storyId, id))) if (t.pageId === p2.id) await saveText(ctx, id, { id: t.id, pageId: t.pageId, style: t.style, text: "{dana} and {pip} ran." });
    const { setNoCharacters } = await import("../src/stories/content");
    await setNoCharacters(ctx, id, p1.id, true);
    await setNoCharacters(ctx, id, p2.id, true);
    await publish(ctx, id);
    const snap = (await getVersion(db, id, 1)).snapshot;
    expect(snap.characters.find((c) => c.tag === "pip")).toMatchObject({ gender: "boy", allowedGenders: ["boy"], nameMaxLength: 12, personalise: "optional" });
    expect(snap.texts.find((t) => t.pageId === p1.id)?.plainNames).toEqual(["Dana"]);
    await updateCast(db, pip.id, { allowedGenders: ["boy", "girl"] });
    const c = await compareVersions(ctx, id, 1, "working");
    expect(c.story).toContain("Pip: orders may pick boy → boy or girl");
  });

  it("applies reviewed suggestions to many texts at once, and saves nothing if a text changed since", async () => {
    const { db, ctx, id, p1, p2 } = await story();
    await addCast(db, id, { name: "Dana", role: "main" });
    await updateCast(db, (await draftView(db, id)).characters[0]!.id, { gender: "girl" });
    const a = await saveText(ctx, id, { pageId: p1.id, style: "Narration", text: "Dana shook her head." });
    const b = await saveText(ctx, id, { pageId: p2.id, style: "Credit", text: "Designed by Dana Jarrah" });
    const view = await draftView(db, id);
    const s = suggestTokens(view.texts, view.characters);
    expect(s.map((x) => [x.word, x.sure])).toEqual([["Dana", true], ["her", true], ["Dana", false]]);
    const edits = [a, b].map((t) => {
      const mine = s.filter((x) => x.textId === t.id);
      return { id: t.id, from: t.text, text: applyTokens(t.text, mine.filter((x) => x.sure).map((x) => ({ start: x.start, end: x.end, token: x.options[0]!.token }))), plainNames: mine.filter((x) => !x.sure).map(plainOf) };
    });

    await saveText(ctx, id, { id: a.id, pageId: p1.id, style: "Narration", text: "Dana shook her head slowly." });
    await expect(applyTextEdits(ctx, id, edits)).rejects.toThrow("A text was changed since the suggestions were made. Nothing was saved; look again.");
    expect((await draftView(db, id)).texts.find((t) => t.id === b.id)!.plainNames).toEqual([]);

    await saveText(ctx, id, { id: a.id, pageId: p1.id, style: "Narration", text: "Dana shook her head." });
    expect(await applyTextEdits(ctx, id, edits)).toBe(2);
    const after = await draftView(db, id);
    expect(after.texts.map((t) => [t.text, t.plainNames])).toEqual([["{dana} shook {dana.his} head.", []], ["Designed by Dana Jarrah", ["Dana"]]]);
    expect(suggestTokens(after.texts, after.characters)).toEqual([]);
    expect((await publishCheck(db, id, settings.stories)).warnings.filter((w) => w.includes("plain words"))).toEqual([]);
  });

  it("does not ask for a token for a character who is never personalised: their name is always as drawn", async () => {
    const { db, ctx, id, p1 } = await story();
    await addCast(db, id, { name: "Dana", role: "main" });
    const santa = await addCast(db, id, { name: "Santa", role: "secondary" });
    await saveText(ctx, id, { pageId: p1.id, style: "Narration", text: "Santa smiled at {dana}." });
    const plain = (w: string[]) => w.filter((x) => x.includes("plain words"));
    expect(plain((await publishCheck(db, id, settings.stories)).warnings)).toEqual(["Santa is written as plain words on page 1, so it will not change with the child. Make it {santa}, or mark it as someone else."]);
    await updateCast(db, santa.id, { gender: "boy", personalise: "never" });
    expect(plain((await publishCheck(db, id, settings.stories)).warnings)).toEqual([]);
    expect(renamable((await draftView(db, id)).characters).map((c) => c.tag)).toEqual(["dana"]);
  });
});
