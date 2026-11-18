/**
 * Story text tokens, as the import template defines them (Tokens sheet):
 *   {hero}            the name as typed          {HERO}       the name in capitals
 *   {hero.he}         he / she                   {hero.He}    He / She
 *   {hero.him} {hero.Him} {hero.his} {hero.His} {hero.hers} {hero.himself}
 *   {hero:boy|girl}   any gendered word, in any language: {hero:son|daughter}
 * The same tokens work for every slot ({friend1}, {dad.he}...). "{hero}'s" needs nothing special.
 */

export type Gender = "boy" | "girl";
export type SlotValue = { name: string; gender: Gender };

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
    if (form) { const p = PRONOUNS[form]; return p ? p[v.gender === "boy" ? 0 : 1] : whole; }
    return isUpper ? v.name.toUpperCase() : v.name;
  });
}

export type TokenProblem = { token: string; message: string };

/** Tokens that would not render: a slot the story does not have, a pronoun form that does not exist, a brace left open. */
export function tokenProblems(text: string, slots: string[]): TokenProblem[] {
  const known = new Set(slots.map((s) => s.toLowerCase()));
  const out: TokenProblem[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const [whole, slot, form] = m;
    if (!known.has(slot!.toLowerCase())) out.push({ token: whole, message: `{${slot}} is not a character in this story` });
    else if (form && !PRONOUNS[form]) out.push({ token: whole, message: `.${form} is not a pronoun form (use he, him, his, hers or himself)` });
  }
  const stripped = text.replace(TOKEN, "");
  if (/[{}]/.test(stripped)) out.push({ token: "{", message: "A brace is not closed, or a token is written wrongly" });
  return out;
}

/** The tokens to offer in the picker for one slot. */
export const tokensFor = (tag: string) => [`{${tag}}`, `{${tag.toUpperCase()}}`, `{${tag}.he}`, `{${tag}.He}`, `{${tag}.him}`, `{${tag}.his}`, `{${tag}.His}`, `{${tag}:boy|girl}`];
