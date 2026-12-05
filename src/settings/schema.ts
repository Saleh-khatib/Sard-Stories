import { z } from "zod";
import { FORCE_SIZES, OUTPUT_SIZES, PERSON_GENERATION, TEXT_ALIGNS } from "./constants";

export { FORCE_SIZES, OUTPUT_SIZES, PERSON_GENERATION, SETTINGS_TABS, type SettingsTab } from "./constants";
export const OutputSizeSchema = z.enum(OUTPUT_SIZES);
export type OutputSize = z.infer<typeof OutputSizeSchema>;

const PriceSchema = z.object({
  inputPerM: z.number().min(0),
  outputImagePerM: z.number().min(0),
  outputTextPerM: z.number().min(0),
});
export type Price = z.infer<typeof PriceSchema>;

/** Tokens assumed per image call, for cost estimates shown before spending. Actual cost comes from usageMetadata. */
const EstimateSchema = z.object({
  inputTokensPerCall: z.number().int().min(0).default(1500),
  outputTokens1K: z.number().int().min(0).default(1120),
  outputTokens2K: z.number().int().min(0).default(1120),
  outputTokens4K: z.number().int().min(0).default(2000),
  experimentExtraPct: z.number().min(0).default(25),
});
export type EstimateSettings = z.infer<typeof EstimateSchema>;

export const ConnectionSchema = z.object({
  project: z.string().default(""),
  location: z.string().default("global"),
});

export const ModelsSchema = z.object({
  sceneEdit: z.string().default("gemini-3-pro-image"),
  characterSheet: z.string().default("gemini-3-pro-image"),
  visionJudge: z.string().default("gemini-3-flash-preview"),
  featureCard: z.string().default("gemini-3-flash-preview"),
  compare: z.array(z.string()).default(["gemini-3-pro-image", "gemini-3.1-flash-image"]),
  maskSuggest: z.string().default("gemini-3-flash-preview"),
  ocr: z.array(z.string()).min(1).default(["gemini-3-flash-preview", "gemini-3.1-pro-preview"]),
  prices: z
    .record(z.string(), PriceSchema)
    .default({
      "gemini-3-pro-image": { inputPerM: 2, outputImagePerM: 120, outputTextPerM: 12 },
      "gemini-3.1-flash-image": { inputPerM: 0.5, outputImagePerM: 60, outputTextPerM: 3 },
      "gemini-2.5-flash-image": { inputPerM: 0.3, outputImagePerM: 30, outputTextPerM: 2.5 },
      "gemini-3-flash-preview": { inputPerM: 0.5, outputImagePerM: 0, outputTextPerM: 3 },
      "gemini-3.1-flash-lite": { inputPerM: 0.25, outputImagePerM: 0, outputTextPerM: 1.5 },
      "gemini-3.1-pro-preview": { inputPerM: 2, outputImagePerM: 0, outputTextPerM: 12 },
    }),
  estimate: EstimateSchema.default(() => EstimateSchema.parse({})),
});

export const GenerationSchema = z.object({
  temperature: z.number().min(0).max(2).default(0.2),
  topP: z.number().min(0).max(1).default(0.95),
  seed: z.number().int().nullable().default(null),
  candidates: z.number().int().min(1).max(4).default(3),
  /** What shows an added person's identity to the model: their photo (paints them in the scene's style) or their sheet. */
  addedPersonReference: z.enum(["photo", "sheet"]).default("photo"),
  concurrency: z.number().int().min(1).max(16).default(4),
  sizeRule: z
    .object({
      maxLongSideFor1K: z.number().int().default(1024),
      maxLongSideFor2K: z.number().int().default(2048),
    })
    .default({ maxLongSideFor1K: 1024, maxLongSideFor2K: 2048 }),
  forceSize: z.enum(FORCE_SIZES).default("off"),
  sheetSize: OutputSizeSchema.default("1K"),
  sheetAspectRatio: z.string().default("3:2"),
  personGeneration: z.enum(PERSON_GENERATION).default("ALLOW_ALL"),
  maxAspectErrorPct: z.number().min(0).default(3),
  maxInlineBytes: z.number().int().default(7_000_000),
  retry: z
    .object({ maxTries: z.number().int().min(1).default(3), baseDelayMs: z.number().int().default(2000) })
    .default({ maxTries: 3, baseDelayMs: 2000 }),
});

export const EnhanceSchema = z.object({
  model: z.string().default("gemini-3-pro-image"),
  size: OutputSizeSchema.default("4K"),
  candidates: z.number().int().min(1).max(4).default(1),
  temperature: z.number().min(0).max(2).default(0.1),
  maxAspectErrorPct: z.number().min(0).default(3),
});

export const MaskingSchema = z.object({
  cropPaddingPct: z.number().min(0).default(15),
  featherPx: z.number().min(0).default(8),
  seamColorMatch: z.boolean().default(true),
  seamMaxShift: z.number().min(0).default(40),
  seamBandPx: z.number().int().min(1).default(12),
  /** Take the model's overall colour drift out of its output, measured where it should have changed nothing (driftmatch.ts). */
  driftMatch: z.boolean().default(true),
  /** Smoothing of the drift field, in crop pixels. */
  driftSigmaPx: z.number().min(4).max(2000).default(60),
  /** Outside pixels differing more than this (0-255) were redrawn by the model and do not count as drift. */
  driftOutlier: z.number().min(1).max(255).default(30),
  /** The largest drift correction per channel (0-255). */
  driftMaxShift: z.number().min(0).max(255).default(30),
  // Skin-tone match: a replaced head's skin is shifted (inside the mask only) towards the original character's skin in
  // the scene's light, so the new face is not paler or cooler than the neck, arms and hands around it.
  skinToneMatch: z.boolean().default(true),
  /** Soften a replaced head that is much sharper than the art around it (see sharpmatch.ts). */
  sharpnessMatch: z.boolean().default(true),
  /** Soften only when the new head has more than this many times the original's fine detail. */
  sharpnessMatchMaxRatio: z.number().min(1).max(20).default(1.6),
  /** After softening, the new head's detail relative to the original's. */
  sharpnessMatchTarget: z.number().min(0.5).max(10).default(1.2),
  /** The strongest blur allowed (sigma, in crop pixels). */
  sharpnessMatchMaxSigma: z.number().min(0.3).max(20).default(4),
  skinStrength: z.number().min(0).max(1).default(1),
  skinLightnessStrength: z.number().min(0).max(1).default(0.7),
  skinMaxShiftL: z.number().min(0).default(25),
  skinMaxShiftAB: z.number().min(0).default(25),
  skinSigmaAB: z.number().min(1).default(16),
  skinMinDeltaE: z.number().min(0).default(4),
  skinMinPixels: z.number().int().min(1).default(300),
  skinYMin: z.number().min(0).max(255).default(60),
  skinCbMin: z.number().min(0).max(255).default(77),
  skinCbMax: z.number().min(0).max(255).default(127),
  skinCrMin: z.number().min(0).max(255).default(133),
  skinCrMax: z.number().min(0).max(255).default(180),
  maskThreshold: z.number().int().min(1).max(255).default(128),
  /** Words in a feature card's hair style that mean long hair; a long-haired person's head zone is grown to hold it. */
  longHairWords: z.array(z.string()).default(["long", "shoulder", "waist", "braid", "plait", "ponytail"]),
  /** How far a long-haired head zone grows below the head, in % of the zone's height. 0 turns growth off. */
  hairGrowDownPct: z.number().min(0).max(300).default(35),
  /** How far it grows to each side, in % of the zone's width. */
  hairGrowSidePct: z.number().min(0).max(100).default(30),
  /** A page whose outer border varies less than this (std dev, 0-255) is plain paper around a framed picture. */
  hairGrowPaperMaxStd: z.number().min(0).max(128).default(6),
  /** On such a page, long hair never grows into pixels this close (RGB distance, 0-255) to the paper colour. */
  hairGrowPaperDistance: z.number().min(0).max(255).default(45),
  sharpnessRingPx: z.number().int().min(1).default(64),
  qaMaxSidePx: z.number().int().default(1024),
  // Local masking sidecar (fine-tuned head detector + SAM 2). Model files are configured on the sidecar itself.
  sidecarUrl: z.string().default("http://127.0.0.1:8765"),
  headScoreMin: z.number().min(0).max(1).default(0.3),
  headNmsIou: z.number().min(0).max(1).default(0.5),
  headMinWidthPct: z.number().min(0).default(3),
  // A head box this much inside a bigger one is a part of that head found again (a face, a hat's bell): only the whole
  // head is kept. Christmas duplicates sit 79-99% inside; real overlapping heads in World Cup at most 57%. Above 1 = off.
  headContainMax: z.number().min(0).max(1.01).default(0.7),
  // The detector also looks at the page centred on a canvas this many times its size (1 = off): it misses close-up heads that fill much
  // of the page (Christmas: Dana's close-ups on 8 pages) and finds them once they fill less of the frame.
  headPadScale: z.number().min(1).max(6).default(3),
  headGrowPct: z.number().min(0).default(12),
  // SAM also gets a point this far down each head box (0 = the box alone). Stops a hat or big hair taking the mask
  // without the face: on the Christmas spreads 0.65 took fully covered faces from 40 to 62 of 88, World Cup 45 to 47 of 47.
  headFacePointY: z.number().min(0).max(1).default(0.65),
  // Cast matching: a head is suggested for a character when its best match to that character's tagged heads is at least this similar
  // and beats the next character by the margin. Everything below stays unassigned for the author.
  castMatchMin: z.number().min(-1).max(1).default(0.5),
  castMatchMargin: z.number().min(0).max(1).default(0.04),
  // Page structure priors: the hero is often the largest head on a page and appears once per page.
  castLargestBoost: z.number().min(0).max(1).default(0.2),
  castPagePenalty: z.number().min(0).max(1).default(0.2),
  // Tuning on a handful of tags made matching worse in testing, so it needs this many tagged heads first.
  castTuneMinTagged: z.number().int().min(2).default(40),
  // Bringing Cast heads onto a page: a head touching one already there keeps the rest of its mask when at least this share
  // of it is left; less means it is that same head found twice, and it is left out.
  castClipKeepMin: z.number().min(0).max(1).default(0.5),
  // Which age sheet a variant uses: up to childMaxYears is the child sheet, up to teenMaxYears the teen sheet, above that the adult sheet.
  castChildMaxYears: z.number().int().min(1).default(12),
  castTeenMaxYears: z.number().int().min(2).default(19),
  castProjectionDim: z.number().int().min(8).default(128),
  castFitEpochs: z.number().int().min(10).default(300),
});

export const QaSchema = z.object({
  edgeSsimMin: z.number().default(0.4),
  seamDeltaMax: z.number().default(16),
  sharpnessRelMin: z.number().default(0.5),
  visionScoreMin: z.number().default(8),
  maxAutoRetries: z.number().int().default(2),
  /**
   * Art text read-back: each entry is a group of characters counted as the same mark (the first stands for all), so
   * a straight and a curly apostrophe match. Everything else must match letter for letter.
   */
  ocrSameMarks: z.array(z.string().min(2)).default(["'\u2019\u2018"]),
  /** Art text read-back: margin around the zone, as a share of its size, so the words are seen whole. */
  ocrPadPct: z.number().min(0).max(100).default(25),
  /** Art text read-back: pixels farther than this from the zone's mask are greyed out, so a nearby line of art text is not read. */
  ocrMaskGrowPx: z.number().int().min(0).max(400).default(24),
  // Repair before retry: a candidate that failed only on things compositing can fix (skin tone, a seam, too sharp)
  // is composited again with stronger corrections and checked again, before a new image is paid for.
  repairEnabled: z.boolean().default(true),
  /** Failed candidates repaired per round, best first. Each repair costs one more judge call. */
  repairPerRound: z.number().int().min(0).max(4).default(1),
  /** The judge's likeness score must be at least this: a face that is not the child is regenerated, never repaired. */
  repairMinLikeness: z.number().min(0).max(10).default(7),
  /** Words in the judge's complaint that compositing can fix. */
  repairWords: z.array(z.string()).default(["skin", "tone", "warm", "cool", "colour", "color", "lighting", "light", "bright", "dark", "halo", "glow", "seam", "sharp", "crisp", "blend", "integrat", "pasted", "contrast", "saturat"]),
  /** Words that mean the drawing itself is wrong: never repaired, even when a fixable word is there too. */
  repairBlockWords: z.array(z.string()).default(["gaze", "pose", "cut off", "cropped", "extra", "leftover", "original face", "old hair", "distort", "anatomy", "glitch", "scale", "size", "missing", "duplicate", "likeness", "does not look like", "different child", "expression", "proportion", "red line", "outline"]),
  /** The feather is this many times wider in a repair, so the new pixels fade into the old ones over a longer edge. */
  repairFeatherMul: z.number().min(1).max(10).default(2.5),
  /** Softening target in a repair: the new head's detail as a multiple of the original's (lower is softer). */
  repairSharpTarget: z.number().min(0.5).max(10).default(1),
  /**
   * In a repair, the new face's skin is also matched to the character's own visible skin (neck, arms, hands) around the
   * zone. Off by default: on Ayah's order (2026-11-29) it brightened faces and passed 1 of 5 repairs, against 3 of 5 without it.
   */
  repairBodySkin: z.boolean().default(false),
  /** How far outside the zone (crop pixels) body skin is looked for. */
  repairBodySkinRingPx: z.number().int().min(4).default(220),
  repairBodySkinStrength: z.number().min(0).max(1).default(0.85),
  repairBodySkinMaxShift: z.number().min(0).default(20),
  repairBodySkinMinPixels: z.number().int().min(1).default(400),
  /**
   * A zone that never passes still gets its best attempt on the page (flagged for review) instead of the original
   * character, when that attempt's judge score is at least placeBestMinScore. The operator confirms or fixes it later.
   */
  placeBestOnFlag: z.boolean().default(true),
  placeBestMinScore: z.number().min(0).max(10).default(5),
});

export const PromptsSchema = z.object({
  characterSheet: z
    .string()
    .default(
      "Create a character sheet of the child in the photo, drawn in the same art style as the reference illustrations ({style_notes}). Show the head and upper body from the front, in profile and from behind. Keep the child's real hair colour ({hair_color}), hair style ({hair_style}), skin tone ({skin_tone}) and eye colour ({eyes}). Notable features: {features}. Plain light background, no text.",
    ),
  sceneEditFront: z
    .string()
    .default(
      "Image 1 is an illustration crop. Image 2 is the same crop with the area to edit outlined in red. Image 3 is the character sheet of the new child ({name}, {gender}). Replace the hero's head and neck inside the red outline with the child from the sheet, seen from the FRONT, in exactly the same art style, line weight, shading and lighting. Hair: {hair_color}, {hair_style}. Skin: {skin_tone}. Eyes: {eyes}. Do not change anything outside the red outline. Image 2 is only a guide: the red line must NOT appear anywhere in your output. The original character's brown hair must be removed completely: no strand of the old hair may remain, and wherever the old hair or head was but the new head does not cover it, paint the surrounding background (sky, leaves, trees) so it continues naturally. Do not add extra faces or text.",
    ),
  sceneEditSide: z
    .string()
    .default(
      "Image 1 is an illustration crop. Image 2 is the same crop with the area to edit outlined in red. Image 3 is the character sheet of the new child ({name}, {gender}). Replace the hero's head and neck inside the red outline with the child from the sheet, seen in PROFILE facing the same direction as the original, in exactly the same art style, line weight, shading and lighting. Hair: {hair_color}, {hair_style}. Skin: {skin_tone}. Do not change anything outside the red outline. Image 2 is only a guide: the red line must NOT appear anywhere in your output. The original character's brown hair must be removed completely: no strand of the old hair may remain, and wherever the old hair or head was but the new head does not cover it, paint the surrounding background (sky, leaves, trees) so it continues naturally. Do not add extra faces or text.",
    ),
  sceneEditBack: z
    .string()
    .default(
      "Image 1 is an illustration crop. Image 2 is the same crop with the area to edit outlined in red. Image 3 is the character sheet of the new child ({name}, {gender}). Replace the hero's head and neck inside the red outline with the back of the child's head from the sheet, seen from BEHIND, in exactly the same art style, line weight, shading and lighting. Hair: {hair_color}, {hair_style}. Skin tone of the neck: {skin_tone}. No face may be visible. Do not change anything outside the red outline. Image 2 is only a guide: the red line must NOT appear anywhere in your output. The original character's brown hair must be removed completely: no strand of the old hair may remain, and wherever the old hair or head was but the new head does not cover it, paint the surrounding background (sky, leaves, trees) so it continues naturally. Do not add extra faces or text.",
    ),
  addPerson: z
    .string()
    .default(
      "Image 1 is a crop of a painted illustration. Image 2 is the same crop with an area outlined in red. Image 3 shows who {name} ({gender}) is: a photo or a character sheet. Paint {name} into the scene inside the red outline as one more member of the family: {stage_desc}, shown full length from head to feet, standing, facing the viewer and smiling, relaxed. Centre {name} in the red outline with the whole body, from the top of the hair to the feet, inside it. Where: {anchor}. Use image 3 ONLY for who {name} is: face, hair ({hair_color}, {hair_style}), skin ({skin_tone}) and eyes ({eyes}). Do NOT copy image 3's drawing style, lighting, clothes or background: draw {name} exactly the way the people already in image 1 are drawn, with the same level of realism, body proportions, brush texture, soft painted edges and colour grading, so nobody could tell {name} was added. Match the scene's light: the same direction, warmth and rim light as on the nearby people, the same atmospheric softness for {name}'s distance from the viewer, and a soft ground shadow falling the same way as theirs. Make {name} as tall as the people beside allow for {name}'s age, with {name}'s feet resting on the ground at the same level as theirs. Simple everyday clothes in colours that suit the scene. Wherever {name} does not stand inside the red outline, keep the background as it is. Do not change anything outside the red outline and do not change any other person. Image 2 is only a guide: the red line must NOT appear anywhere in your output. Do not add any other people, faces or text.",
    ),
  standIn: z
    .string()
    .default(
      "Image 1 is a crop of a painted illustration. Image 2 is the same crop with one person outlined in red. Image 3 shows who {name} ({gender}) is: a photo or a character sheet. Remove the person inside the red outline completely and paint {name} in their place as a different member of the family: {stage_desc}, shown as much of the body as the outline holds, in the same pose and spot. {name} has {name}'s OWN height and build for {name}'s age, NOT the height or build of the person who stood there: where the old person was taller or wider than {name}, paint the background (sky, trees, wall, people behind) so it continues naturally. Keep {name}'s feet on the same ground. Use image 3 ONLY for who {name} is: face, hair ({hair_color}, {hair_style}), skin ({skin_tone}) and eyes ({eyes}); dress {name} in simple everyday clothes that suit {name}, never the old person's clothes. Draw {name} exactly the way the other people in image 1 are drawn: the same realism, proportions, brush texture, soft painted edges, colour grading and light, so nobody could tell {name} was painted later. No trace of the old person (face, beard, hair, shirt, hands) may remain. Do not change anything outside the red outline and do not change any other person. Image 2 is only a guide: the red line must NOT appear in your output. Do not add any other people, faces or text.",
    ),
  judgeStandIn: z
    .string()
    .default(
      "This person was painted in place of a different person who stood there before. Image 1 shows who the new person is; likeness compares with it. The new person must have their own age's height and build, not the old person's (a teenager girl must not tower over the adults or wear the old man's body and shirt), and no trace of the old person may remain. styleMatch compares with the OTHER people and background in image 3: a pasted-on look, a halo or a hard edge around the person scores 3 or less and must not pass.",
    ),
  longHairLine: z
    .string()
    .default("{name}'s hair is long ({hair_style}): let it fall naturally to its full length over the shoulders and down the back, as far as the red outline allows. Never cut it short or tuck it into a bob."),
  addPersonAnchor: z.string().default("standing beside the other people in the scene"),
  judgeAddedPerson: z
    .string()
    .default(
      "This person was newly painted into the scene, where no one stood before. Image 1 shows who the person is (a photo or a character sheet); likeness compares the new person with it. styleMatch compares how the new person is drawn with how the OTHER people and the background in image 3 are drawn (realism, proportions, brushwork, lighting, shadows), never with image 1: a flat cartoon figure on a painted scene, a missing or wrong ground shadow, a figure cut off by a straight edge, or a figure that looks pasted on scores 3 or less and must not pass.",
    ),
  featureCard: z
    .string()
    .default(
      "Look at this photo of a child and describe only visible physical features as JSON: hairColor, hairStyle, skinTone, eyes, notableFeatures (array of short strings, e.g. glasses, freckles, dimples). Be concise and factual.",
    ),
  judge: z
    .string()
    .default(
      "You are a strict art-director checking a personalised children's book illustration. Image 1 is the character sheet of the child. Image 2 is the ORIGINAL crop. Image 3 is the EDITED crop. Feature card: {feature_card}. View: {view}. Score from 1 to 10: likeness (does the head in image 3 look like the child on the sheet), featureMatch (hair colour/style, skin tone, eyes match the card), styleMatch (same art style, line weight, shading as image 2). Report artifacts (visible seams, smudges, wrong anatomy, leftover original face) and extraFaces. overall is 1-10 overall quality. pass is true only if it is usable in print. reason is one short sentence.",
    ),
  enhance: z
    .string()
    .default(
      "Upscale and enhance this image to the highest possible resolution and sharpness. Keep the composition, every object, every face, all colours, all text and the art style exactly as they are: do not add, remove, move or restyle anything. Reconstruct fine detail (line work, textures, hair, fabric, foliage) cleanly and crisply, with no blur, no noise, no compression artifacts, no watermark and no border.",
    ),
  ageSheet: z
    .string()
    .default(
      "Image 1 is the approved character sheet of a child, drawn in the story's art style. Draw the SAME person as {stage_desc}. Keep the hair colour ({hair_color}), a hair style that suits the age, the skin tone ({skin_tone}), the eye colour ({eyes}) and the recognisable facial features ({features}). Same art style and same layout (front, side and back views), plain light background, no text.",
    ),
  ageStageDesc: z.object({ child: z.string().default("a young child of about 6 years old"), teen: z.string().default("a teenager of about 15 years old"), adult: z.string().default("an adult of about 30 years old") }).default({ child: "a young child of about 6 years old", teen: "a teenager of about 15 years old", adult: "an adult of about 30 years old" }),
  ageStageLine: z.object({ child: z.string().default("The hero is a young child."), teen: z.string().default("The hero is a teenager, so give the head the proportions of a teenager."), adult: z.string().default("The hero is a grown adult, so give the head and neck adult proportions.") }).default({ child: "The hero is a young child.", teen: "The hero is a teenager, so give the head the proportions of a teenager.", adult: "The hero is a grown adult, so give the head and neck adult proportions." }),
  artText: z
    .string()
    .default(
      'Image 1 is an illustration crop that contains the words "{old_words}" inside the area outlined in red in image 2. Re-letter ONLY those words so they read exactly "{new_words}", letter for letter and digit for digit, in capitals if the original is in capitals. Keep the same font, letter height, colour, outline, perspective, fabric folds, shadows and lighting. Do not change anything outside the red outline. Image 2 is only a guide: the red line must NOT appear in your output. Do not add or remove any other text.',
    ),
  ocr: z
    .string()
    .default(
      'Transcribe the text written in this image exactly as it appears, letter for letter and digit for digit, keeping capitalisation. Do not correct spelling and do not guess missing letters. Return JSON {"text": "..."}. If there is no readable text, return an empty string.',
    ),
  maskSuggestCharacter: z
    .string()
    .default(
      "The red crosshair (also at x={x}, y={y} on a 0-1000 grid, x from the left edge, y from the top) marks one character. Trace the outline of THAT character's head as a closed polygon of 40 to 60 points, tightly following the silhouette: all hair including every tuft, both ears if visible, the face if visible, and the neck down to where the clothes collar begins. Exclude the clothes and every other character. Coordinates are normalised 0-1000.",
    ),
  retryHint: z.string().default("Fix these problems from the previous attempt: {problems}."),
  improvePrompt: z
    .string()
    .default(
      "Rewrite the user's idea as one detailed, specific prompt for an image generation model. Keep every requirement the user gave, add concrete visual detail (subject, setting, lighting, composition, style), and do not add text, logos or watermarks. Return JSON with a single field: prompt.",
    ),
  styleNotes: z.string().default("soft children's picture-book illustration, clean outlines, warm colours"),
  /** The sheet's style note for a story with an art style, so sheets match its pages instead of the general note. */
  storyStyleNotes: z.string().default("{art_style} illustration, exactly like the reference pages: the same level of realism, proportions, brushwork, shading and lighting, not simplified into flat cartoon shapes"),
});

/** The choices the Create Story wizard offers. Lists, so adding an art style or a language needs no code change. */
export const StoriesSchema = z.object({
  artStyles: z.array(z.string()).default(["Watercolour", "Cartoon", "Painted", "Line art"]),
  ageRanges: z.array(z.string().regex(/^\d+-\d+$/)).default(["0-3", "3-5", "5-8", "8-12"]),
  languages: z.array(z.string()).default(["English", "Arabic"]),
  rtlLanguages: z.array(z.string()).default(["Arabic"]),
  tags: z.array(z.string()).default(["Sport", "Adventure", "Family", "Holiday", "Bedtime"]),
  accentColors: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).default(["#f97316", "#256f82", "#16a34a", "#db2777", "#2563eb"]),
  pageSizes: z.array(z.string().regex(/^\d+(\.\d+)?x\d+(\.\d+)?$/)).min(1).default(["300x270", "210x210"]),
  shapeTolerance: z.number().min(0).max(0.5).default(0.03),
  gutterMm: z.number().min(0).default(15),
  /** A name this long is used to test every page's text (the longest name an order is likely to give). */
  longestName: z.string().min(1).default("Christopherson"),
  /** Text boxes keep this far from the trim and from the fold of a spread. */
  textSafeMm: z.number().min(0).default(10),
  /** Art below this resolution at print size is flagged (pixels per inch). */
  printDpi: z.number().int().min(72).max(1200).default(300),
  /** Importing a designer's PDF: lines whose edges or baselines are this close (points) line up. */
  importMatchPt: z.number().min(0.1).max(20).default(1.5),
  /** Importing a designer's PDF: paragraphs closer than this many lines, in the same look, join one text box. */
  importBoxGapLines: z.number().min(1).max(10).default(3),
  /** Importing a designer's PDF: a sheet with no pictures (shapes and colour only) is drawn at this resolution. */
  importVectorDpi: z.number().int().min(72).max(1200).default(300),
});

const HEX = /^#[0-9a-fA-F]{6}$/;

/** How one kind of story text is set in print: its font, size, colour, glow and alignment, and how far it may shrink to fit its box. */
export const TextStyleSchema = z.object({
  name: z.string().trim().min(1),
  /** A font file uploaded in Settings, kept under the storage root as fonts/<file>. Null sets the text in the app's own sans. */
  font: z.string().regex(/^[0-9a-f]{16}\.(ttf|otf)$/).nullable().default(null),
  sizePt: z.number().min(4).max(300).default(18),
  color: z.string().regex(HEX).default("#1f1a14"),
  /** A soft outline behind the letters, so text reads over busy art. 0 is none. */
  glowPt: z.number().min(0).max(24).default(0),
  glowColor: z.string().regex(HEX).default("#ffffff"),
  align: z.enum(TEXT_ALIGNS).default("center"),
  /** A multiple of the size. */
  lineHeight: z.number().min(0.8).max(3).default(1.25),
  /** Text that overflows its box shrinks, but never below this share of its size: below it the page is flagged. */
  minShrinkPct: z.number().int().min(30).max(100).default(80),
});
export type TextStyle = z.infer<typeof TextStyleSchema>;

/**
 * A text's own look, kept from a designer's PDF. It replaces its style's font, size, colour, glow, alignment and
 * line height; the style still says how far the text may shrink to fit.
 */
export const TextLookSchema = TextStyleSchema.pick({ font: true, sizePt: true, color: true, glowPt: true, glowColor: true, align: true, lineHeight: true }).extend({
  /** The PDF's font (its PostScript name), so the right file is found once it is uploaded. */
  fontName: z.string().trim().max(200).nullable().default(null),
});
export type TextLook = z.infer<typeof TextLookSchema>;

const style = (name: string, more: Partial<TextStyle> = {}) => TextStyleSchema.parse({ name, ...more });

/** The text styles a story's text picks from. A text names its style, so renaming a style here leaves texts to be set again. */
export const TextSchema = z.object({
  styles: z.array(TextStyleSchema).min(1)
    .refine((l) => new Set(l.map((s) => s.name.toLowerCase())).size === l.length, "Two styles have the same name")
    .default(() => [style("Title", { sizePt: 40, lineHeight: 1.1 }), style("Narration"), style("Dialogue"), style("Credit", { sizePt: 10 })]),
});

export const QueueSchema = z.object({
  name: z.string().default("render"),
  sceneConcurrency: z.number().int().min(1).max(8).default(2),
});

export const OrdersSchema = z.object({
  // The photo check on the order form. Each one warns; the operator decides.
  photoMinSidePx: z.number().int().min(64).default(600),
  // Edge contrast (variance of the Laplacian at up to 1024 px). A sharp phone photo measured 96; blurred by 1 px, 42; by 2 px, 14.
  photoSharpnessMin: z.number().min(0).default(25),
  // Look for the face with the local head detector (it found a real child's face at 0.95).
  photoFaceCheck: z.boolean().default(true),
  // Added to an order's estimate for automatic retries of failed candidates.
  estimateRetryPct: z.number().min(0).default(30),
  // Disk space. After a book PDF is built: delete the order's older book PDFs, and the image files of attempts that
  // were not chosen (their database records stay).
  keepOnlyLatestPdf: z.boolean().default(true),
  trimAttemptsAfterPdf: z.boolean().default(true),
});

export const M1SettingsSchema = z.object({
  version: z.number().int().default(1),
  connection: ConnectionSchema.default(() => ConnectionSchema.parse({})),
  models: ModelsSchema.default(() => ModelsSchema.parse({})),
  generation: GenerationSchema.default(() => GenerationSchema.parse({})),
  enhance: EnhanceSchema.default(() => EnhanceSchema.parse({})),
  masking: MaskingSchema.default(() => MaskingSchema.parse({})),
  qa: QaSchema.default(() => QaSchema.parse({})),
  prompts: PromptsSchema.default(() => PromptsSchema.parse({})),
  queue: QueueSchema.default(() => QueueSchema.parse({})),
  stories: StoriesSchema.default(() => StoriesSchema.parse({})),
  text: TextSchema.default(() => TextSchema.parse({})),
  orders: OrdersSchema.default(() => OrdersSchema.parse({})),
});

export type M1Settings = z.infer<typeof M1SettingsSchema>;
export type GenerationSettings = z.infer<typeof GenerationSchema>;
export type MaskingSettings = z.infer<typeof MaskingSchema>;
export type QaSettings = z.infer<typeof QaSchema>;
export type OrdersSettings = z.infer<typeof OrdersSchema>;

