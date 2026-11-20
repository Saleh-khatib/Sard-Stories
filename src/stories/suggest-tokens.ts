import { renamable, type Personalise } from "./characters";
import { findNames, genderedToken, renderTokens, type Gender } from "./tokens";

/**
 * Suggestions for turning a story's plain words into tokens, story-wide: a character's name ("Dana" → {dana}), a
 * pronoun ("she" → {dana.he}, "her" → {dana.his} or {dana.him}) and a gendered word ("little girl" →
 * {dana:boy|girl}). English text only (Arabic grammar changes with gender in every verb, so it is written by hand).
 * Rules, not a model: a person reads every suggestion; the ones the rules are unsure of start unticked.
 * Pure, for the screen and tests.
 */

export type SuggestCharacter = { tag: string; name: string; gender: Gender | null; role?: "main" | "secondary" | null; personalise?: Personalise | null };
export type SuggestText = { id: string; text: string; style: string; plainNames: string[] };
export type TokenOption = { token: string; reads: string };
export type TokenSuggestion = {
  id: string; textId: string; start: number; end: number; word: string;
  tag: string; name: string; kind: "name" | "pronoun" | "word";
  /** The first is the rules' choice. */
  options: TokenOption[];
  /** False when the rules are unsure who or what it is: the suggestion starts unticked. */
  sure: boolean;
  why?: string;
};

// After "her", these words mean "her" is the object ("carried her backward", "gave her a star"); otherwise it owns the next word ("her head").
const OBJECT_NEXT = new Set(("a an the some this that these those one all both each every up down back backward backwards forward forwards away out off " +
  "in on into onto inside outside to toward towards with without and or but nor as so too again home here there now then when while because if " +
  "from at by for of over under around round through across along behind beside near past about gently softly tightly closely quickly slowly very just").split(" "));

// Gendered words as [boy, girl]. "hero" is left out: it is used for girls too.
const WORDS: [string, string][] = [
  ["boy", "girl"], ["boys", "girls"], ["son", "daughter"], ["sons", "daughters"], ["brother", "sister"], ["brothers", "sisters"],
  ["prince", "princess"], ["king", "queen"], ["nephew", "niece"], ["grandson", "granddaughter"],
];

const TOKEN_SPAN = /\{[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z]+|:[^{}|]*\|[^{}]*)?\}/g;

type Case = "lower" | "title" | "upper";
const caseOf = (w: string): Case => (w.length > 1 && w === w.toUpperCase() ? "upper" : w[0] === w[0]!.toUpperCase() ? "title" : "lower");
const inCase = (w: string, c: Case) => (c === "upper" ? w.toUpperCase() : c === "title" ? w[0]!.toUpperCase() + w.slice(1) : w);

/** What a token reads as for a boy and for a girl: "he / she". */
export const readsAs = (token: string, tag: string) =>
  (["boy", "girl"] as const).map((g) => renderTokens(token, { [tag]: { name: "Name", gender: g } })).join(" / ");

const opt = (token: string, tag: string): TokenOption => ({ token, reads: readsAs(token, tag) });

/** The next word after a position, or "" at punctuation or the end. */
function nextWord(text: string, at: number): string {
  const m = /^\s+([A-Za-z]+)/.exec(text.slice(at));
  return m ? m[1]!.toLowerCase() : "";
}

/** The token choices for a pronoun or gendered word of a character drawn as `g`, or null when the word is not one. */
function choices(word: string, g: Gender, tag: string, text: string, end: number): { kind: "pronoun" | "word"; options: TokenOption[] } | null {
  const lower = word.toLowerCase(), c = caseOf(word);
  if (c === "upper" && lower.length > 1 && ["she", "her", "hers", "herself", "he", "him", "his", "himself"].includes(lower)) return null; // no capitals form for pronouns
  const t = (form: string) => opt(`{${tag}.${form}}`, tag);
  const objectNext = (() => { const n = nextWord(text, end); return !n || OBJECT_NEXT.has(n); })();
  if (g === "girl") {
    if (lower === "she") return { kind: "pronoun", options: [t(c === "title" ? "He" : "he")] };
    if (lower === "her") {
      const own = t(c === "title" ? "His" : "his"), obj = t(c === "title" ? "Him" : "him");
      return { kind: "pronoun", options: objectNext ? [obj, own] : [own, obj] };
    }
    if (lower === "hers") return { kind: "pronoun", options: [c === "title" ? opt(genderedToken(tag, "His", "Hers"), tag) : t("hers")] };
    if (lower === "herself") return { kind: "pronoun", options: [c === "title" ? opt(genderedToken(tag, "Himself", "Herself"), tag) : t("himself")] };
  } else {
    if (lower === "he") return { kind: "pronoun", options: [t(c === "title" ? "He" : "he")] };
    if (lower === "him") return { kind: "pronoun", options: [t(c === "title" ? "Him" : "him")] };
    if (lower === "his") {
      const own = t(c === "title" ? "His" : "his");
      // "the book is his." reads "hers" for a girl.
      return { kind: "pronoun", options: c !== "title" && !nextWord(text, end) ? [t("hers"), own] : [own] };
    }
    if (lower === "himself") return { kind: "pronoun", options: [c === "title" ? opt(genderedToken(tag, "Himself", "Herself"), tag) : t("himself")] };
  }
  const pair = WORDS.find(([b, gl]) => (g === "boy" ? b : gl) === lower);
  if (pair) return { kind: "word", options: [opt(genderedToken(tag, inCase(pair[0], c), inCase(pair[1], c)), tag)] };
  return null;
}

const GENDERED = new RegExp(`(?<![\\p{L}\\p{N}_{])(${["she", "her", "hers", "herself", "he", "him", "his", "himself", ...WORDS.flat()].join("|")})(?![\\p{L}\\p{N}_])`, "giu");

/**
 * Every suggestion for the story's texts, read in book order (pronouns are matched to the character named before them).
 * Names follow `findNames` (names the author confirmed as plain words are skipped); a pronoun or gendered word goes to the
 * only character drawn in that gender, else to the one of them last named, unsure. Characters never personalised get none.
 */
export function suggestTokens(texts: SuggestText[], cast: SuggestCharacter[]): TokenSuggestion[] {
  const named = renamable(cast);
  const out: TokenSuggestion[] = [];
  const last: Partial<Record<Gender, SuggestCharacter>> = {};
  const byTag = new Map(cast.map((c) => [c.tag.toLowerCase(), c]));
  const nameRe = cast.filter((c) => c.name.trim()).map((c) => ({ c, re: new RegExp(`(?<![\\p{L}\\p{N}_{])${c.name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "giu") }));

  for (const t of texts) {
    const from = out.length;
    const skip = new Set(t.plainNames.map((p) => p.toLowerCase()));
    const tokens = [...t.text.matchAll(TOKEN_SPAN)].map((m) => [m.index!, m.index! + m[0].length] as const);
    const inToken = (s: number, e: number) => tokens.some(([a, b]) => s < b && e > a);

    // Who is named where (plain or as a token), to follow the story's last-named boy and girl.
    const mentions: { at: number; c: SuggestCharacter }[] = [];
    for (const { c, re } of nameRe) for (const m of t.text.matchAll(re)) if (!inToken(m.index!, m.index! + m[0].length)) mentions.push({ at: m.index!, c });
    for (const m of t.text.matchAll(TOKEN_SPAN)) {
      const c = byTag.get(/^\{([A-Za-z][A-Za-z0-9_]*)/.exec(m[0])![1]!.toLowerCase());
      if (c) mentions.push({ at: m.index!, c });
    }
    mentions.sort((a, b) => a.at - b.at);

    for (const h of findNames(t.text, named, t.plainNames)) {
      const surname = /^\s+\p{Lu}\p{Ll}+/u.exec(t.text.slice(h.end));
      const credit = /credit/i.test(t.style);
      const why = credit ? "In a credit: the name may be a real person's." : surname ? `“${h.word}${surname[0]}” looks like someone's full name.` : undefined;
      out.push({ id: `${t.id}:${h.start}`, textId: t.id, start: h.start, end: h.end, word: h.word, tag: h.tag, name: h.name, kind: "name", options: [{ token: h.token, reads: "the child's name" }], sure: !why, why });
    }

    let mi = 0;
    for (const m of t.text.matchAll(GENDERED)) {
      const start = m.index!, end = start + m[0].length, word = m[0];
      while (mi < mentions.length && mentions[mi]!.at < start) { const c = mentions[mi++]!.c; if (c.gender) last[c.gender] = c; }
      if (inToken(start, end) || skip.has(word.toLowerCase())) continue;
      for (const g of ["girl", "boy"] as const) {
        const drawn = cast.filter((c) => c.gender === g), may = named.filter((c) => c.gender === g);
        if (!may.length) continue;
        const prev = last[g];
        // A pronoun right after a character never personalised is most likely theirs: leave it to the author.
        if (drawn.length > 1 && prev && !may.includes(prev)) continue;
        const who = drawn.length === 1 ? may[0]! : prev && may.includes(prev) ? prev : may[0]!;
        const c = choices(word, g, who.tag, t.text, end);
        if (!c) continue;
        const sure = drawn.length === 1;
        out.push({ id: `${t.id}:${start}`, textId: t.id, start, end, word, tag: who.tag, name: who.name, kind: c.kind, options: c.options, sure,
          why: sure ? undefined : `More than one ${g} in the story: is it ${who.name}?` });
      }
    }
    while (mi < mentions.length) { const c = mentions[mi++]!.c; if (c.gender) last[c.gender] = c; }
    out.push(...out.splice(from).sort((a, b) => a.start - b.start));
  }
  return out;
}

/** The text with the chosen tokens in place of their words. Each choice is { start, end, token } from a suggestion on this text. */
export function applyTokens(text: string, chosen: { start: number; end: number; token: string }[]): string {
  let out = text;
  for (const c of [...chosen].sort((a, b) => b.start - a.start)) out = out.slice(0, c.start) + c.token + out.slice(c.end);
  return out;
}

/** What to remember for a suggestion left as written, so it is not suggested again: the name, or the word. */
export const plainOf = (s: TokenSuggestion) => (s.kind === "name" ? s.name : s.word.toLowerCase());
