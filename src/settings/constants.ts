/**
 * Value lists shared by the schema and the screens. No zod here, so screens can import them without
 * pulling the validator into the browser.
 */
export const OUTPUT_SIZES = ["1K", "2K", "4K"] as const;
export const FORCE_SIZES = ["off", ...OUTPUT_SIZES] as const;
export const PERSON_GENERATION = ["ALLOW_ALL", "ALLOW_ADULT", "ALLOW_NONE"] as const;
export const SETTINGS_TABS = ["connection", "models", "generation", "enhance", "masking", "qa", "queue", "prompts", "stories", "text", "orders"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export const TEXT_ALIGNS = ["left", "center", "right"] as const;
