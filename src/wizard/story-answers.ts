import type { StorySettings } from "../stories/schema";

/** The wizard's answers for a story, read from its settings, and how an answer is saved back into them. */

export type StoryAnswers = { name: string; artStyle: string; ageRange: string; language: string; accentColor: string; tags: string[] };

export function answersOf(name: string, s: StorySettings): StoryAnswers {
  return { name, artStyle: s.artStyle, ageRange: s.ageMin != null && s.ageMax != null ? `${s.ageMin}-${s.ageMax}` : "", language: s.language, accentColor: s.accentColor, tags: s.tags };
}

/** The settings after one answer. Choosing a language also sets the reading direction. */
export function applyAnswer(s: StorySettings, field: string, value: unknown, rtlLanguages: string[]): StorySettings {
  switch (field) {
    case "artStyle": return { ...s, artStyle: String(value) };
    case "ageRange": {
      const m = /^(\d+)-(\d+)$/.exec(String(value));
      return m ? { ...s, ageMin: Number(m[1]), ageMax: Number(m[2]) } : s;
    }
    case "language": return { ...s, language: String(value), readingDirection: rtlLanguages.includes(String(value)) ? "rtl" : "ltr" };
    case "accentColor": return { ...s, accentColor: String(value) };
    case "tags": return { ...s, tags: Array.isArray(value) ? value.map(String) : [] };
    default: return s;
  }
}
