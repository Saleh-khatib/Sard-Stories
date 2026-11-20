import * as fontkit from "fontkit";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { STORAGE_ROOT } from "../orders/service";
import type { TextStyle } from "../settings/schema";
import type { Measure } from "../stories/text-fit";

/**
 * Font files for text styles, kept under the storage root as fonts/<hash>.<ttf|otf>. A file is named by its
 * contents, so a saved settings version always points at the same letters: uploading a new cut of a font adds a
 * new file and never replaces the old one.
 */

export const fontsRoot = (root = STORAGE_ROOT) => join(root, "fonts");
/** The path the file route serves a font from. */
export const fontUrlPath = (file: string) => `storage/fonts/${file}`;

/** `postscript` is the font's PostScript name, the name a PDF gives it ("FuturaLTPro-Book"). */
export type FontInfo = { file: string; family: string; style: string; fileName: string; postscript: string | null };
type Meta = { fileName: string };

const FILE = /^[0-9a-f]{16}\.(ttf|otf)$/;

function open(buf: Buffer): fontkit.Font {
  let f: fontkit.Font | fontkit.FontCollection;
  try { f = fontkit.create(buf); } catch { throw new Error("This file is not a font. Upload a TTF or OTF file."); }
  if ("fonts" in f) throw new Error("This file holds a collection of fonts. Upload one TTF or OTF file.");
  if (!f.numGlyphs || !f.unitsPerEm) throw new Error("This font has no letters in it.");
  return f;
}

const infoOf = (file: string, f: fontkit.Font, fileName: string): FontInfo => ({ file, family: f.familyName || fileName, style: f.subfamilyName || "Regular", fileName, postscript: f.postscriptName || null });

/** Checks the file is a single TTF or OTF font, then keeps it. Uploading the same file twice keeps one copy. */
export async function saveFont(fileName: string, data: Buffer, root?: string): Promise<FontInfo> {
  const ext = extname(fileName).slice(1).toLowerCase();
  if (ext !== "ttf" && ext !== "otf") throw new Error("Upload a TTF or OTF font file.");
  const f = open(data);
  const file = `${createHash("sha256").update(data).digest("hex").slice(0, 16)}.${ext}`;
  const dir = fontsRoot(root);
  await mkdir(dir, { recursive: true });
  if (!existsSync(join(dir, file))) {
    await writeFile(join(dir, file), data);
    await writeFile(join(dir, `${file}.json`), JSON.stringify({ fileName } satisfies Meta));
  }
  return infoOf(file, f, fileName);
}

export async function listFonts(root?: string): Promise<FontInfo[]> {
  const dir = fontsRoot(root);
  if (!existsSync(dir)) return [];
  const out: FontInfo[] = [];
  for (const file of (await readdir(dir)).filter((n) => FILE.test(n)).sort()) {
    try {
      const meta = existsSync(join(dir, `${file}.json`)) ? (JSON.parse(await readFile(join(dir, `${file}.json`), "utf8")) as Meta) : { fileName: file };
      out.push(infoOf(file, open(await readFile(join(dir, file))), meta.fileName));
    } catch { /* a damaged file is left out of the list */ }
  }
  return out.sort((a, b) => `${a.family} ${a.style}`.localeCompare(`${b.family} ${b.style}`));
}

const cache = new Map<string, fontkit.Font>();

/** What the publish check needs from a font: the width of text in it, and the letters it has no glyph for. */
export type FontMetrics = { measure: Measure; missing: (text: string) => string[] };

/**
 * A font file's metrics: widths from its own glyph advances and kerning (shaped, so Arabic joins as it prints).
 * Null when the file is missing.
 */
export async function fontMetrics(file: string, root?: string): Promise<FontMetrics | null> {
  if (!FILE.test(file)) return null;
  const abs = join(fontsRoot(root), file);
  let f = cache.get(abs);
  if (!f) {
    if (!existsSync(abs)) return null;
    f = open(await readFile(abs));
    cache.set(abs, f);
  }
  const font = f;
  return {
    measure: (text, size) => (font.layout(text).advanceWidth / font.unitsPerEm) * size,
    missing: (text) => [...new Set([...text].filter((ch) => /\S/.test(ch) && !font.hasGlyphForCodePoint(ch.codePointAt(0)!)))],
  };
}

/** The text styles and their fonts, for the publish check. */
export const textCheck = (styles: TextStyle[], root?: string) => ({ styles, fonts: (file: string) => fontMetrics(file, root) });
