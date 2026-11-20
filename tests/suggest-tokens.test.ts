import { describe, expect, it } from "vitest";
import { applyTokens, plainOf, suggestTokens, type SuggestCharacter, type SuggestText } from "../src/stories/suggest-tokens";
import { renderTokens } from "../src/stories/tokens";

const cast: SuggestCharacter[] = [
  { tag: "mira", name: "Mira", gender: "girl", role: "main" },
  { tag: "pip", name: "Pip", gender: "boy", role: "secondary", personalise: "never" },
  { tag: "santa", name: "Santa", gender: "boy", role: "secondary", personalise: "never" },
];
const text = (id: string, t: string, style = "Narration", plainNames: string[] = []): SuggestText => ({ id, text: t, style, plainNames });
const pick = (all: ReturnType<typeof suggestTokens>, textId: string) =>
  all.filter((s) => s.textId === textId).map((s) => [s.word, s.options[0]!.token, s.sure]);

describe("token suggestions", () => {
  it("turns the hero's name, pronouns and gendered words into tokens, and tells her and her apart", () => {
    const all = suggestTokens([
      text("t1", "The girl who saved the snow"),
      text("t2", "Mira shook her head. The bridge carried her backward! She gave Pip her hand."),
      text("t3", "Santa smiled. He gave her a tiny star. Her little star!"),
      text("t4", "\"Choose wisely, little girl!\" The prize is hers. Mira looked at herself."),
    ], cast);
    expect(pick(all, "t1")).toEqual([["girl", "{mira:boy|girl}", true]]);
    expect(pick(all, "t2")).toEqual([
      ["Mira", "{mira}", true], ["her", "{mira.his}", true], ["her", "{mira.him}", true], ["She", "{mira.He}", true], ["her", "{mira.his}", true],
    ]);
    // "He" is Santa's, who is never personalised: no suggestion. "her a" is the object.
    expect(pick(all, "t3")).toEqual([["her", "{mira.him}", true], ["Her", "{mira.His}", true]]);
    expect(pick(all, "t4")).toEqual([["girl", "{mira:boy|girl}", true], ["hers", "{mira.hers}", true], ["Mira", "{mira}", true], ["herself", "{mira.himself}", true]]);
  });

  it("reads right for a boy and for a girl once applied", () => {
    const t = text("t", "Mira shook her head. The bridge carried her backward! She was a brave girl.");
    const s = suggestTokens([t], cast);
    const out = applyTokens(t.text, s.map((x) => ({ start: x.start, end: x.end, token: x.options[0]!.token })));
    expect(out).toBe("{mira} shook {mira.his} head. The bridge carried {mira.him} backward! {mira.He} was a brave {mira:boy|girl}.");
    expect(renderTokens(out, { mira: { name: "Omar", gender: "boy" } })).toBe("Omar shook his head. The bridge carried him backward! He was a brave boy.");
    expect(renderTokens(out, { mira: { name: "Lina", gender: "girl" } })).toBe("Lina shook her head. The bridge carried her backward! She was a brave girl.");
    expect(s.find((x) => x.word === "her")!.options.map((o) => o.reads)).toEqual(["his / her", "him / her"]);
  });

  it("is unsure of a credit or a full name, and skips what the author left as written", () => {
    const all = suggestTokens([
      text("c", "Designed by Mira Haddad", "Credit"),
      text("d", "Mira Haddad drew this."),
      text("e", "Mira waved to her friend.", "Narration", ["Mira", "her"]),
      text("f", "{mira} waved. {mira.He} smiled at her."),
    ], cast);
    expect(all.filter((s) => s.textId === "c").map((s) => [s.word, s.sure])).toEqual([["Mira", false]]);
    expect(all.find((s) => s.textId === "d")!.why).toContain("full name");
    expect(all.filter((s) => s.textId === "e")).toEqual([]);
    expect(pick(all, "f")).toEqual([["her", "{mira.him}", true]]);
    expect(plainOf(all.find((s) => s.textId === "c")!)).toBe("Mira");
  });

  it("with two girls, gives a pronoun to the one last named and asks; none for a girl never personalised", () => {
    const two: SuggestCharacter[] = [...cast, { tag: "lina", name: "Lina", gender: "girl", role: "secondary" }, { tag: "mum", name: "Mum", gender: "girl", role: "secondary", personalise: "never" }];
    const all = suggestTokens([text("a", "Lina ran. She laughed."), text("b", "She jumped."), text("c", "Mum smiled. She waved.")], two);
    expect(all.filter((s) => s.kind === "pronoun").map((s) => [s.textId, s.tag, s.sure])).toEqual([["a", "lina", false], ["b", "lina", false]]);
  });

  it("gives a boy hero his pronouns, with 'his' at the end of a sentence read as hers", () => {
    const boy: SuggestCharacter[] = [{ tag: "omar", name: "Omar", gender: "boy", role: "main" }];
    const all = suggestTokens([text("a", "Omar lost his hat. The hat was his. Santa thanked him, the brave boy.")], boy);
    expect(pick(all, "a")).toEqual([["Omar", "{omar}", true], ["his", "{omar.his}", true], ["his", "{omar.hers}", true], ["him", "{omar.him}", true], ["boy", "{omar:boy|girl}", true]]);
  });
});
