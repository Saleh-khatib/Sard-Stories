import type { GoogleGenAI } from "@google/genai";
import type { M1Settings } from "../settings/schema";
import { generateJson, imagePart } from "./genai";

export interface OcrRead {
  model: string;
  text: string;
  costUsd: number;
  error: string | null;
}

export function normalizeText(s: string): string {
  return s.normalize("NFC").replace(/\s+/g, " ").trim();
}

/** Each group's characters become its first one, so marks the settings call the same compare equal. */
function foldMarks(s: string, sameMarks: readonly string[]): string {
  let out = s;
  for (const g of sameMarks) {
    const chars = [...g];
    for (const c of chars.slice(1)) out = out.split(c).join(chars[0]!);
  }
  return out;
}

/**
 * Letter for letter, digit for digit, including capitalisation. Only whitespace is forgiven, plus the punctuation
 * groups Settings lists as the same mark (straight and curly apostrophes).
 */
export function exactMatch(read: string, expected: string, sameMarks: readonly string[] = []): boolean {
  return foldMarks(normalizeText(read), sameMarks) === foldMarks(normalizeText(expected), sameMarks);
}

/** Expands name tokens: {hero} is the name, {HERO} is the name in capitals. */
export function expandTemplate(template: string, names: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => {
    const lower = k.toLowerCase();
    const name = names[lower];
    if (name === undefined) return m;
    return k === k.toUpperCase() ? name.toUpperCase() : name;
  });
}

/** Reads the art text with every OCR model in Settings. The words only pass if every read matches exactly. */
export async function readArtText(
  client: GoogleGenAI,
  settings: M1Settings,
  png: Buffer,
  expected: string,
): Promise<{ exact: boolean; reads: OcrRead[]; costUsd: number }> {
  const reads = await Promise.all(
    settings.models.ocr.map(async (model): Promise<OcrRead> => {
      try {
        const r = await generateJson<{ text: string }>(client, settings, {
          model,
          parts: [imagePart(png), { text: settings.prompts.ocr }],
          schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
        });
        return { model, text: r.value.text ?? "", costUsd: r.costUsd, error: null };
      } catch (e) {
        return { model, text: "", costUsd: 0, error: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
  return {
    exact: reads.length > 0 && reads.every((r) => !r.error && exactMatch(r.text, expected, settings.qa.ocrSameMarks)),
    reads,
    costUsd: reads.reduce((a, r) => a + r.costUsd, 0),
  };
}
