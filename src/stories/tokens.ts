/**
 * Story text tokens, as the import template defines them (Tokens sheet):
 *   {hero}            the name as typed          {HERO}       the name in capitals
 *   {hero.full}       the full name, when the order gives one (the cover's "Kian Madanat"), else the name
 *   {hero.he}         he / she                   {hero.He}    He / She
 *   {hero.him} {hero.Him} {hero.his} {hero.His} {hero.hers} {hero.himself}
 *   {hero:boy|girl}   any gendered word, in any language: {hero:son|daughter}
 * The same tokens work for every slot ({friend1}, {dad.he}...). "{hero}'s" needs nothing special.
 */

export type Gender = "boy" | "girl";
export type SlotValue = { name: string; gender: Gender; /** The full name; missing or empty reads as the name. */ fullName?: string | null };

const PRONOUNS: Record<string, [string, string]> = {
  he: ["he", "she"], He: ["He", "She"],
  him: ["him", "her"], Him: ["Him", "Her"],
  his: ["his", "her"], His: ["His", "Her"],
  hers: ["his", "hers"],
  himself: ["himself", "herself"],
};

const TOKEN = /\{([A-Za-z][A-Za-z0-9_]*)(?:\.([A-Za-z]+)|:([^{}|]*)\|([^{}]*))?\}/g;

/** Fill in every token for the given slots. A slot that is not given is left as written. */
export function renderTokens(text: string, slots: Record<string, SlotValue>): string {
  return text.replace(TOKEN, (whole, slot: string, form?: string, boy?: string, girl?: string) => {
    const isUpper = slot === slot.toUpperCase() && slot !== slot.toLowerCase();
    const v = slots[slot] ?? slots[slot.toLowerCase()];
    if (!v) return whole;
    if (boy !== undefined) return v.gender === "boy" ? boy : girl ?? "";
    if (form === "full") { const full = v.fullName?.trim() || v.name; return isUpper ? full.toUpperCase() : full; }
    if (form) { const p = PRONOUNS[form]; return p ? p[v.gender === "boy" ? 0 : 1] : whole; }
    return isUpper ? v.name.toUpperCase() : v.name;
  });
}

export type TokenProblem = { token: string; message: string };

/**
 * Tokens that would not render: a slot the story does not have (an age's tag is pointed back to its character), a
 * pronoun form that does not exist, a gendered word missing the form for a gender the character allows, a brace
 * left open.
 */
export function tokenProblems(text: string, slots: string[], opts: { ages?: Record<string, string>; allowed?: Record<string, Gender[]> } = {}): TokenProblem[] {
  const known = new Set(slots.map((s) => s.toLowerCase()));
  const ages = new Map(Object.entries(opts.ages ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const allowed = new Map(Object.entries(opts.allowed ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const out: TokenProblem[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const [whole, slot, form, boy, girl] = m;
    const key = slot!.toLowerCase();
    if (!known.has(key)) {
      const person = ages.get(key);
      out.push({ token: whole, message: person ? `{${slot}} is an age of a character: use {${person}}, the text is the same at every age` : `{${slot}} is not a character in this story` });
    } else if (form && form !== "full" && !PRONOUNS[form]) out.push({ token: whole, message: `.${form} is not a pronoun form (use he, him, his, hers or himself), or .full for the full name` });
    else if (boy !== undefined) {
      const may = allowed.get(key) ?? ["boy", "girl"];
      const missing = (["boy", "girl"] as const).filter((g) => may.includes(g) && !(g === "boy" ? boy : girl)!.trim());
      if (missing.length) out.push({ token: whole, message: `${whole} has no ${missing.join(" or ")} form` });
    }
  }
  const stripped = text.replace(TOKEN, "");
  if (/[{}]/.test(stripped)) out.push({ token: "{", message: "A brace is not closed, or a token is written wrongly" });
  return out;
}

/** The tokens the picker offers for one character, with what each one reads as. */
export const tokenChoices = (tag: string): { token: string; label: string }[] => [
  { token: `{${tag}}`, label: "Name" },
  { token: `{${tag.toUpperCase()}}`, label: "NAME" },
  { token: `{${tag}.full}`, label: "Full name" },
  { token: `{${tag}.he}`, label: "he / she" },
  { token: `{${tag}.He}`, label: "He / She" },
  { token: `{${tag}.him}`, label: "him / her" },
  { token: `{${tag}.his}`, label: "his / her" },
  { token: `{${tag}.His}`, label: "His / Her" },
  { token: `{${tag}.hers}`, label: "his / hers" },
  { token: `{${tag}.himself}`, label: "himself / herself" },
];

/** A gendered word for one character: {tag:boy form|girl form}. Braces and bars are taken out of the forms. */
export const genderedToken = (tag: string, boy: string, girl: string) => `{${tag}:${boy.replace(/[{}|]/g, "")}|${girl.replace(/[{}|]/g, "")}}`;

const isUpperSlot = (slot: string) => slot === slot.toUpperCase() && slot !== slot.toLowerCase();

/** The text with every token of one character moved to a new tag, keeping capitals ({HERO} → {DANA}). */
export function renameSlot(text: string, from: string, to: string): string {
  const f = from.toLowerCase();
  return text.replace(TOKEN, (whole, slot: string) => (slot.toLowerCase() === f ? whole.replace(slot, isUpperSlot(slot) ? to.toUpperCase() : to) : whole));
}

/** Does the text use this character's tokens? */
export const usesSlot = (text: string, tag: string) => [...text.matchAll(TOKEN)].some((m) => m[1]!.toLowerCase() === tag.toLowerCase());

export type NameHit = { start: number; end: number; word: string; tag: string; name: string; token: string };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");

/**
 * Where a character's name is written as plain words instead of a token: "Dana ran" → {dana}, "DANA" → {DANA}.
 * Whole words only, never inside a token. Names listed in `plain` were confirmed as plain words and are skipped.
 */
export function findNames(text: string, characters: { tag: string; name: string }[], plain: string[] = []): NameHit[] {
  const skip = new Set(plain.map((p) => p.toLowerCase()));
  const inToken = [...text.matchAll(TOKEN)].map((m) => [m.index!, m.index! + m[0].length] as const);
  const hits: NameHit[] = [];
  for (const c of characters) {
    const name = c.name.trim();
    if (!name || skip.has(name.toLowerCase())) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}_{])${escape(name)}(?![\\p{L}\\p{N}_])`, "giu");
    for (const m of text.matchAll(re)) {
      const start = m.index!, end = start + m[0].length;
      if (inToken.some(([a, b]) => start < b && end > a) || hits.some((h) => start < h.end && end > h.start)) continue;
      const upper = m[0] === m[0].toUpperCase() && m[0] !== m[0].toLowerCase() && m[0].length > 1;
      hits.push({ start, end, word: m[0], tag: c.tag, name, token: `{${upper ? c.tag.toUpperCase() : c.tag}}` });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** The text with one found name turned into its token. */
export const tokeniseHit = (text: string, h: NameHit) => text.slice(0, h.start) + h.token + text.slice(h.end);
