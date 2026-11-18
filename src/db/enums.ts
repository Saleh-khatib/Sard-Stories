/** Value lists shared by the database schema and the screens. No drizzle here, so screens can import them. */
export const INSTANCE_KINDS = ["character", "art_text", "fixed_person"] as const;
export const AGE_STAGES = ["child", "teen", "adult"] as const;
export const VIEWS = ["front", "side", "back"] as const;
export type InstanceKind = (typeof INSTANCE_KINDS)[number];
export type AgeStage = (typeof AGE_STAGES)[number];
export type View = (typeof VIEWS)[number];
