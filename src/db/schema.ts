import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import type { AgeStage, InstanceKind, View } from "./enums";
import type { TextLook } from "../settings/schema";

export { AGE_STAGES, INSTANCE_KINDS, VIEWS, type AgeStage, type InstanceKind, type View } from "./enums";

export const settingsVersions = sqliteTable("settings_versions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  createdAt: text("created_at").notNull(),
  values: text("values", { mode: "json" }).$type<unknown>().notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(false),
  note: text("note"),
});

export const scenes = sqliteTable("scenes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  originalPath: text("original_path").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  createdAt: text("created_at").notNull(),
  /** The story page this scene was opened from. Null for scenes added on their own (the M1/M2 test scenes). */
  storyPageId: text("story_page_id").references(() => storyPages.id),
  /** Set on the frozen copy a publish makes of each page; orders render these, never the working scenes. */
  storyVersionId: text("story_version_id"),
});

export const instances = sqliteTable("instances", {
  id: text("id").primaryKey(),
  sceneId: text("scene_id").notNull().references(() => scenes.id),
  kind: text("kind").$type<InstanceKind>().notNull(),
  slotKey: text("slot_key").notNull().default("hero"),
  ageStage: text("age_stage").$type<AgeStage>().notNull().default("child"),
  view: text("view").$type<View>().notNull().default("front"),
  maskPath: text("mask_path").notNull(),
  originalWords: text("original_words"),
  newWordsTemplate: text("new_words_template"),
  sortOrder: integer("sort_order").notNull().default(0),
  /** The cast member this zone shows (story pages); slotKey keeps the tag the pipeline reads. */
  castId: text("cast_id"),
  /** Where the character is, in words, for the model and the operator. */
  anchor: text("anchor"),
  visibleFeatures: text("visible_features", { mode: "json" }).$type<VisibleFeatures>(),
}, (t) => [index("instances_scene").on(t.sceneId)]);

export interface VisibleFeatures {
  face: boolean;
  hair: boolean;
  neck: boolean;
  ears: boolean;
}

export const orders = sqliteTable("orders", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status").$type<OrderStatus>().notNull().default("draft"),
  settingsVersion: integer("settings_version").notNull(),
  estCost: real("est_cost").notNull().default(0),
  actualCost: real("actual_cost").notNull().default(0),
  createdAt: text("created_at").notNull(),
  /** Orders keep the exact story version they were made from. */
  storyId: text("story_id"),
  storyVersion: integer("story_version"),
  /** Who the book is for, as Sard staff took the order. */
  customerName: text("customer_name"),
  customerPhone: text("customer_phone"),
  customerNotes: text("customer_notes"),
  /** Why the order stopped (a sheet or page that failed every attempt), shown to the operator. */
  lastError: text("last_error"),
  /**
   * Characters painted as another person of the order, by tag: { dad: "sister" } paints Dad's zones as the order's
   * Sister (for a family without that member). Null or empty: every character is itself or kept as drawn.
   */
  standIns: text("stand_ins", { mode: "json" }).$type<Record<string, string> | null>(),
  /**
   * Story page numbers left out of this order's book (a page the customer does not want, such as a duplicate scene).
   * Null or empty: every page of the story version is in the book.
   */
  hiddenPages: text("hidden_pages", { mode: "json" }).$type<number[] | null>(),
});

export interface SheetRef {
  path: string;
  approved: boolean;
  costUsd: number;
  /** 1 for the first sheet; a regenerate makes the next one, and the earlier ones move to the profile's sheet history. */
  version?: number;
}
export type SheetHistory = { stage: AgeStage; path: string; costUsd: number; version: number; approved: boolean; replacedAt: string }[];

/** draft → sheets (being made) → approve (gate 1: the operator approves each child's sheet) → running → done | flagged | error. */
export const ORDER_STATUSES = ["draft", "sheets", "approve", "running", "done", "flagged", "error"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const childProfiles = sqliteTable("child_profiles", {
  id: text("id").primaryKey(),
  orderId: text("order_id").notNull().references(() => orders.id),
  slotKey: text("slot_key").notNull().default("hero"),
  name: text("name").notNull(),
  /** The full name, for the places a story shows it ({hero.full}, such as the cover); null reads as the name. */
  fullName: text("full_name"),
  gender: text("gender").$type<"boy" | "girl">().notNull(),
  photoPath: text("photo_path").notNull(),
  featureCard: text("feature_card", { mode: "json" }).$type<Record<string, unknown>>(),
  sheets: text("sheets", { mode: "json" }).$type<Partial<Record<AgeStage, SheetRef>>>().notNull().default({}),
  /** The photo check when the order was made: what was measured and the warnings the operator saw. */
  photoCheck: text("photo_check", { mode: "json" }).$type<PhotoCheck>(),
  /** Sheets replaced by a regenerate: never deleted (rule 5), and their cost stays in the order's cost. */
  sheetHistory: text("sheet_history", { mode: "json" }).$type<SheetHistory>().notNull().default([]),
});

export type PhotoCheck = { width: number; height: number; sharpness: number; faces: number | null; warnings: string[] };

/** One row per generated candidate. Nothing is ever overwritten: a retry or regenerate is a new version. */
export const sceneRenders = sqliteTable("scene_renders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderId: text("order_id").notNull().references(() => orders.id),
  instanceId: text("instance_id").notNull().references(() => instances.id),
  version: integer("version").notNull(),
  candidate: integer("candidate").notNull(),
  status: text("status").$type<"ok" | "failed_qa" | "rejected" | "error">().notNull(),
  qaScores: text("qa_scores", { mode: "json" }).$type<Record<string, unknown>>(),
  qaReason: text("qa_reason"),
  outputSize: text("output_size"),
  outputPath: text("output_path"),
  compositePath: text("composite_path"),
  costUsd: real("cost_usd").notNull().default(0),
  ms: integer("ms").notNull().default(0),
  selected: integer("selected", { mode: "boolean" }).notNull().default(false),
  inputs: text("inputs", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  promptVersion: text("prompt_version").notNull(),
  settingsVersion: integer("settings_version").notNull(),
  createdAt: text("created_at").notNull(),
}, (t) => [index("scene_renders_order").on(t.orderId, t.instanceId)]);

export const sceneResults = sqliteTable("scene_results", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderId: text("order_id").notNull().references(() => orders.id),
  sceneId: text("scene_id").notNull().references(() => scenes.id),
  status: text("status").$type<"done" | "flagged" | "error">().notNull(),
  path: text("path"),
  flaggedInstances: text("flagged_instances", { mode: "json" }).$type<{ instanceId: string; reason: string }[]>().notNull().default([]),
  costUsd: real("cost_usd").notNull().default(0),
  outsideUnionIdentical: integer("outside_union_identical", { mode: "boolean" }),
  createdAt: text("created_at").notNull(),
}, (t) => [index("scene_results_order_scene").on(t.orderId, t.sceneId)]);

export const orderScenes = sqliteTable("order_scenes", {
  orderId: text("order_id").notNull().references(() => orders.id),
  sceneId: text("scene_id").notNull().references(() => scenes.id),
}, (t) => [index("order_scenes_order").on(t.orderId)]);

/** A story is a set of page images. Cast members are the people in it; every detected head belongs to at most one. */
export const stories = sqliteTable("stories", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Learned projection (rows x dim) fitted from the author's tagging, used to compare heads. */
  projection: text("projection", { mode: "json" }).$type<number[][] | null>(),
  detectedAt: text("detected_at"),
  createdAt: text("created_at").notNull(),
  status: text("status").$type<StoryStatus>().notNull().default("draft"),
  /** The live (published) version number, or null before the first publish. */
  currentVersion: integer("current_version"),
  /** The version the working copy will become when published, or null when it matches the live version. */
  draftVersion: integer("draft_version").default(1),
  /** The wizard step to resume at. */
  draftStep: text("draft_step"),
  settings: text("settings", { mode: "json" }).$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: text("updated_at"),
});

export const STORY_STATUSES = ["draft", "published", "archived"] as const;
export type StoryStatus = (typeof STORY_STATUSES)[number];

/** Every published version, frozen: its snapshot and a copy of its page images and masks. Never updated. */
export const storyVersions = sqliteTable("story_versions", {
  id: text("id").primaryKey(),
  storyId: text("story_id").notNull().references(() => stories.id),
  /** v1, v2... for published versions; null for an autosave kept before a restore replaced the working copy. */
  number: integer("number"),
  kind: text("kind").$type<"published" | "autosave">().notNull(),
  snapshot: text("snapshot", { mode: "json" }).$type<unknown>().notNull(),
  assetsDir: text("assets_dir").notNull(),
  basedOn: integer("based_on"),
  actor: text("actor").notNull(),
  note: text("note"),
  createdAt: text("created_at").notNull(),
}, (t) => [uniqueIndex("story_versions_story_number").on(t.storyId, t.number)]);

/** Story text, one block per row, on a page. Tokens such as {hero} and {hero.he} are filled in for each order. */
export const storyTexts = sqliteTable("story_texts", {
  id: text("id").primaryKey(),
  storyId: text("story_id").notNull().references(() => stories.id),
  pageId: text("page_id").notNull().references(() => storyPages.id),
  style: text("style").notNull(),
  text: text("text").notNull(),
  /** The Arabic text, when the story is also sold in Arabic. */
  textAr: text("text_ar"),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Character names the author confirmed are plain words here, not the character ("Designed by Dana Jarrah"). */
  plainNames: text("plain_names", { mode: "json" }).$type<string[]>().notNull().default([]),
  /** Where the text sits, in pixels of the page's picture (a spread's box is on the whole spread). Null until placed. */
  box: text("box", { mode: "json" }).$type<{ x: number; y: number; w: number; h: number }>(),
  /** The text's own look from a designer's PDF (font, size, colour, glow…), over its style. Null uses the style. */
  look: text("look", { mode: "json" }).$type<TextLook>(),
}, (t) => [index("story_texts_page").on(t.pageId)]);

/** Append-only log of everything done to a story. The Library's activity feed reads it across all stories. */
export const storyEvents = sqliteTable("story_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storyId: text("story_id").notNull(),
  /** Kept on the event, so the log still reads after a draft story is deleted. */
  storyName: text("story_name").notNull(),
  at: text("at").notNull(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  version: integer("version"),
  summary: text("summary").notNull(),
  data: text("data", { mode: "json" }).$type<Record<string, unknown>>(),
});

export const storyPages = sqliteTable("story_pages", {
  id: text("id").primaryKey(),
  storyId: text("story_id").notNull().references(() => stories.id),
  number: integer("number").notNull(),
  imagePath: text("image_path").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  /** The author says this page has no one to swap (a text page, a landscape), so it counts as mapped. */
  noCharacters: integer("no_characters", { mode: "boolean" }).notNull().default(false),
  /** "single": one book page; "spread": one picture across two facing pages, split at the fold; "cover": back, spine and front. */
  layout: text("layout").$type<"single" | "spread" | "cover">().notNull().default("single"),
}, (t) => [index("story_pages_story").on(t.storyId)]);

export const castMembers = sqliteTable("cast_members", {
  id: text("id").primaryKey(),
  storyId: text("story_id").notNull().references(() => stories.id),
  name: text("name").notNull(),
  /** Token used in orders, e.g. hero, dad, friend1. */
  tag: text("tag").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  /** A variant (for example "Saleh at 16") points at its person (the group "Saleh"). Persons have no parent. */
  parentId: text("parent_id"),
  ageYears: integer("age_years"),
  /** What the author wants to remember: outfit, hair, "scar on the left cheek", why this is not the same boy as page 12... */
  notes: text("notes"),
  /** The main character is the child being ordered for; secondary characters can be personalised too. Set on persons. */
  role: text("role").$type<"main" | "secondary">(),
  /** The character's gender in the story as drawn: the text reads this way when the character is not personalised. Set on persons. */
  gender: text("gender").$type<"boy" | "girl">(),
  /** The genders an order may choose for this character. */
  allowedGenders: text("allowed_genders", { mode: "json" }).$type<("boy" | "girl")[]>().notNull().default(["boy", "girl"]),
  /** The longest name an order may give, when the name is drawn into the art (a jersey, a title). */
  nameMaxLength: integer("name_max_length"),
  /** Must an order personalise this character? Null: by role (main required, secondary optional). */
  personalise: text("personalise").$type<"required" | "optional" | "never">(),
});

export const headDetections = sqliteTable("head_detections", {
  id: text("id").primaryKey(),
  storyId: text("story_id").notNull().references(() => stories.id),
  pageId: text("page_id").notNull().references(() => storyPages.id),
  kind: text("kind").notNull().default("head"),
  box: text("box", { mode: "json" }).$type<[number, number, number, number]>().notNull(),
  score: real("score").notNull(),
  maskPath: text("mask_path").notNull(),
  cropPath: text("crop_path").notNull(),
  embedding: text("embedding", { mode: "json" }).$type<number[]>().notNull(),
  /** Confirmed by the author. */
  castId: text("cast_id").references(() => castMembers.id),
  /** Suggested by similarity, waiting for the author. */
  suggestedCastId: text("suggested_cast_id").references(() => castMembers.id),
  suggestedScore: real("suggested_score"),
  /** Background crowd or something the author does not want swapped. */
  ignored: integer("ignored", { mode: "boolean" }).notNull().default(false),
  /** Author's comment on this head, passed along to image generation. */
  note: text("note"),
}, (t) => [index("head_detections_page").on(t.pageId), index("head_detections_story").on(t.storyId)]);
