import { z } from "zod";
import { AGE_STAGES, INSTANCE_KINDS, VIEWS } from "../db/enums";
import { TextLookSchema } from "../settings/schema";

/**
 * A story version as data: settings, pages, characters and zones (the masked areas the app may change).
 * Asset paths are relative to the version folder, so a snapshot plus its folder is the whole version.
 */

export const StorySettingsSchema = z.object({
  artStyle: z.string().default(""),
  ageMin: z.number().int().min(0).nullable().default(null),
  ageMax: z.number().int().min(0).nullable().default(null),
  language: z.string().default(""),
  readingDirection: z.enum(["ltr", "rtl"]).default("ltr"),
  accentColor: z.string().default(""),
  tags: z.array(z.string()).default([]),
  /** One book page, in millimetres. Null until chosen; a spread picture covers two pages side by side. */
  pageWidthMm: z.number().positive().nullable().default(null),
  pageHeightMm: z.number().positive().nullable().default(null),
  /** The cover's spine between the back and the front, in millimetres (the printer gives it; it grows with the page count). */
  spineMm: z.number().min(0).max(200).default(0),
  /** Which half of the cover picture is the front. Null: the right in a left-to-right book, the left in a right-to-left one. */
  coverFront: z.enum(["left", "right"]).nullable().default(null),
});
export type StorySettings = z.infer<typeof StorySettingsSchema>;

export const VisibleFeaturesSchema = z.object({ face: z.boolean(), hair: z.boolean(), neck: z.boolean(), ears: z.boolean() });
export const DEFAULT_FEATURES = { face: true, hair: true, neck: true, ears: true } as const;

const RectSchema = z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int(), h: z.number().int() });

export const SnapshotSchema = z.object({
  schema: z.literal(1),
  name: z.string(),
  settings: StorySettingsSchema,
  pages: z.array(z.object({
    id: z.string(), number: z.number().int(), image: z.string(), width: z.number().int(), height: z.number().int(),
    /** Nothing to swap on this page (a text page): it needs no zones. */
    noCharacters: z.boolean(),
    /** One book page, or a spread across two facing pages (split at the fold in the book). */
    layout: z.enum(["single", "spread", "cover"]).default("single"),
  })),
  characters: z.array(z.object({
    id: z.string(), parentId: z.string().nullable(), role: z.enum(["main", "secondary"]).nullable(),
    name: z.string(), tag: z.string(), ageYears: z.number().int().nullable(), notes: z.string().nullable(),
    /** Set on persons: the gender as drawn, the genders an order may pick, a name length limit, and whether orders personalise it. */
    gender: z.enum(["boy", "girl"]).nullable().default(null),
    allowedGenders: z.array(z.enum(["boy", "girl"])).min(1).default(["boy", "girl"]),
    nameMaxLength: z.number().int().positive().nullable().default(null),
    personalise: z.enum(["required", "optional", "never"]).nullable().default(null),
  })),
  zones: z.array(z.object({
    id: z.string(), pageId: z.string(), characterId: z.string().nullable(),
    kind: z.enum(INSTANCE_KINDS), slotKey: z.string(), ageStage: z.enum(AGE_STAGES), view: z.enum(VIEWS),
    rect: RectSchema, grid: z.string(), mask: z.string(),
    anchor: z.string().nullable(), visibleFeatures: VisibleFeaturesSchema,
    originalWords: z.string().nullable(), newWordsTemplate: z.string().nullable(),
  })),
  /** Story text boxes, added with the wizard's text step. */
  texts: z.array(z.object({ id: z.string(), pageId: z.string(), style: z.string(), text: z.string(), textAr: z.string().nullable().default(null),
    /** Character names confirmed as plain words in this block, not the character. */
    plainNames: z.array(z.string()).default([]),
    /** Where the text sits, in pixels of the page's picture. Null until placed. */
    box: RectSchema.nullable().default(null),
    /** The text's own look from a designer's PDF, over its style. */
    look: TextLookSchema.nullable().default(null) })).default([]),
});
export type Snapshot = z.infer<typeof SnapshotSchema>;

/** The 10 by 10 grid cells a rectangle covers, columns A to J and rows 1 to 10: "C3:E5", or "C3" for one cell. */
export function gridOf(r: { x: number; y: number; w: number; h: number }, width: number, height: number): string {
  const col = (x: number) => "ABCDEFGHIJ"[Math.min(9, Math.max(0, Math.floor((x / width) * 10)))]!;
  const row = (y: number) => Math.min(10, Math.max(1, Math.floor((y / height) * 10) + 1));
  const a = `${col(r.x)}${row(r.y)}`, b = `${col(r.x + Math.max(0, r.w - 1))}${row(r.y + Math.max(0, r.h - 1))}`;
  return a === b ? a : `${a}:${b}`;
}

export const pageAsset = (n: number) => `assets/pages/p${String(n).padStart(3, "0")}.png`;
export const maskAsset = (zoneId: string) => `assets/masks/${zoneId}.png`;
