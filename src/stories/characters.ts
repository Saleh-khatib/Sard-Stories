import type { Gender } from "./tokens";

/**
 * A story character as the text sees it: its tag (the token, {dana}), its name and gender as drawn (how the text
 * reads when an order does not personalise it), and the rules an order must follow. Pure, for server and screens.
 */

export type Personalise = "required" | "optional" | "never";
export const GENDERS: Gender[] = ["boy", "girl"];

export type TextCharacter = {
  id: string; name: string; tag: string; role: "main" | "secondary" | null;
  gender: Gender | null; allowedGenders: Gender[]; nameMaxLength: number | null;
  /** Resolved: the main character is always required; a secondary one is optional unless the author says otherwise. */
  personalise: Personalise;
};

export const personaliseOf = (role: "main" | "secondary" | null, p: Personalise | null | undefined): Personalise => (role === "main" ? "required" : p ?? "optional");

/** Characters whose name can change with an order. A "never" character is always as drawn, so their name written as plain words is right. */
export const renamable = <T extends { role?: "main" | "secondary" | null; personalise?: Personalise | null }>(cast: T[]): T[] =>
  cast.filter((c) => personaliseOf(c.role ?? null, c.personalise) !== "never");

export function textCharacter(c: { id: string; name: string; tag: string; role: "main" | "secondary" | null; gender: Gender | null; allowedGenders: Gender[]; nameMaxLength: number | null; personalise: Personalise | null }): TextCharacter {
  const allowed = GENDERS.filter((g) => c.allowedGenders.includes(g));
  return { id: c.id, name: c.name, tag: c.tag, role: c.role ?? null, gender: c.gender ?? null, allowedGenders: allowed.length ? allowed : [...GENDERS], nameMaxLength: c.nameMaxLength ?? null, personalise: personaliseOf(c.role, c.personalise) };
}

/** The gender to preview first: as drawn when it is allowed, otherwise the first allowed one. */
export const previewGender = (c: Pick<TextCharacter, "gender" | "allowedGenders">): Gender => (c.gender && c.allowedGenders.includes(c.gender) ? c.gender : c.allowedGenders[0] ?? "boy");

/** The longest-name test for one character: the test name, cut to the character's own limit. */
export const longestNameFor = (test: string, c: Pick<TextCharacter, "nameMaxLength">) => (c.nameMaxLength ? test.slice(0, c.nameMaxLength) : test);
