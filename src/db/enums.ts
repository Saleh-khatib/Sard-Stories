/** Value lists shared by the database schema and the screens. No drizzle here, so screens can import them. */
export const INSTANCE_KINDS = ["character", "art_text", "fixed_person", "added_person"] as const;
export const AGE_STAGES = ["child", "teen", "adult"] as const;
export const VIEWS = ["front", "side", "back"] as const;
export type InstanceKind = (typeof INSTANCE_KINDS)[number];
export type AgeStage = (typeof AGE_STAGES)[number];
export type View = (typeof VIEWS)[number];
/** Zones that become a person from the order: a drawn character replaced, or a new person painted into the art. */
export const isPersonZone = (kind: string): kind is "character" | "added_person" => kind === "character" || kind === "added_person";
