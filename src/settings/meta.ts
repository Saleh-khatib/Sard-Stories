import type { SettingsTab } from "./constants";

/**
 * How each setting is shown: a plain label, a hint, a unit and the section it sits in.
 * Values and defaults live in schema.ts only; this file is wording. A test checks every setting has an entry.
 */

export type FieldMeta = { label: string; hint?: string; unit?: string; section?: string };

export const TAB_META: Record<SettingsTab, { label: string; intro: string }> = {
  connection: { label: "Connection", intro: "Which Google Cloud project and region the models run in. Keys never pass through this page." },
  models: { label: "Models", intro: "Which model does each job, and what each one costs." },
  generation: { label: "Generation", intro: "How scene edits and character sheets are requested from the model." },
  enhance: { label: "Image studio", intro: "Defaults for enhancing and generating in the Lab's image studio." },
  masking: { label: "Masking & Cast", intro: "Compositing, the local masking service, head detection and Cast matching." },
  qa: { label: "Quality checks", intro: "Thresholds an edit must pass before it is used. Art text also needs an exact OCR read-back, always." },
  queue: { label: "Queue", intro: "How rendering jobs are queued." },
  orders: { label: "Orders", intro: "The checks on a new order's photos, and what its estimate allows for." },
  prompts: { label: "Prompts", intro: "The text sent to the models. Words in {braces} are filled in for each order." },
  stories: { label: "Stories", intro: "The choices the Create Story wizard offers for a story's settings." },
  text: { label: "Text styles", intro: "How story text is set in print. Sizes are in points on the printed page; a text that overflows its box shrinks down to its smallest size, and below it the page is flagged." },
};

/** Paths edited as one value (a table or a list), not field by field. */
export const ATOMIC_PATHS = ["models.prices", "text.styles"];

export const FIELD_META: Record<string, FieldMeta> = {
  "connection.project": { label: "Google Cloud project", hint: "Empty uses GOOGLE_CLOUD_PROJECT from the server's environment." },
  "connection.location": { label: "Location", hint: "Gemini 3 image models are served from global." },

  "models.sceneEdit": { label: "Scene edit", hint: "Swaps the child into each scene crop.", section: "Jobs" },
  "models.characterSheet": { label: "Character sheet", hint: "Draws the child's sheet from the photo.", section: "Jobs" },
  "models.visionJudge": { label: "Quality judge", hint: "Scores likeness, features and style.", section: "Jobs" },
  "models.featureCard": { label: "Feature card", hint: "Reads hair, skin and eyes from the child's photo.", section: "Jobs" },
  "models.maskSuggest": { label: "Head outline", hint: "Draws the outline when you click a head in Scenes.", section: "Jobs" },
  "models.ocr": { label: "Text read-back", hint: "Reads art text back letter for letter, tried in this order.", section: "Jobs" },
  "models.compare": { label: "Models to compare", hint: "Used by the M1 experiment in the Lab.", section: "Jobs" },
  "models.estimate.inputTokensPerCall": { label: "Input tokens per call", unit: "tokens", hint: "Prompt and reference images, assumed for estimates.", section: "Estimates" },
  "models.estimate.outputTokens1K": { label: "Output tokens for a 1K image", unit: "tokens", section: "Estimates" },
  "models.estimate.outputTokens2K": { label: "Output tokens for a 2K image", unit: "tokens", section: "Estimates" },
  "models.estimate.outputTokens4K": { label: "Output tokens for a 4K image", unit: "tokens", section: "Estimates" },
  "models.estimate.experimentExtraPct": { label: "Extra for sheets and checks", unit: "%", hint: "Added to the M1 experiment estimate for the character sheet and judge calls.", section: "Estimates" },
  "models.prices": { label: "Price table", hint: "US dollars per million tokens. Used for estimates and the recorded cost of every call.", section: "Prices" },

  "generation.temperature": { label: "Temperature", hint: "Lower keeps results closer to the original. 0 to 2.", section: "Sampling" },
  "generation.topP": { label: "Top P", hint: "0 to 1.", section: "Sampling" },
  "generation.seed": { label: "Seed", hint: "Empty picks a new random seed each time.", section: "Sampling" },
  "generation.candidates": { label: "Versions per instance", hint: "Parallel attempts; the best one that passes is kept. 1 to 4.", section: "Sampling" },
  "generation.addedPersonReference": { label: "Added person shown by", hint: "Photo paints them in the page's own style; the sheet tends to come out as a flat drawing on painted art.", section: "Sampling" },
  "generation.concurrency": { label: "Parallel model calls", hint: "Lower it if Google rate-limits the project. 1 to 16.", section: "Sampling" },
  "generation.sizeRule.maxLongSideFor1K": { label: "Ask for 1K up to", unit: "px", hint: "Long side of the crop.", section: "Output size" },
  "generation.sizeRule.maxLongSideFor2K": { label: "Ask for 2K up to", unit: "px", hint: "Above this, 4K.", section: "Output size" },
  "generation.forceSize": { label: "Force output size", hint: "Off follows the rule above. For testing only.", section: "Output size" },
  "generation.maxAspectErrorPct": { label: "Largest aspect ratio error", unit: "%", hint: "Crops snap to a supported ratio within this.", section: "Output size" },
  "generation.maxInlineBytes": { label: "Largest inline image", unit: "bytes", hint: "Vertex limit per image; larger references are scaled down.", section: "Output size" },
  "generation.sheetSize": { label: "Character sheet size", section: "Scene edits" },
  "generation.sheetAspectRatio": { label: "Character sheet aspect ratio", hint: "For example 3:2.", section: "Scene edits" },
  "generation.personGeneration": { label: "People in images", hint: "Must be ALLOW_ALL, or edits of children are blocked.", section: "Scene edits" },
  "generation.retry.maxTries": { label: "Tries per call", hint: "For rate limits and server errors; separate from quality retries.", section: "Retries" },
  "generation.retry.baseDelayMs": { label: "First retry delay", unit: "ms", hint: "Doubles with each try.", section: "Retries" },

  "enhance.model": { label: "Model" },
  "enhance.size": { label: "Output size" },
  "enhance.candidates": { label: "Versions per image", hint: "1 to 4." },
  "enhance.temperature": { label: "Temperature", hint: "0 to 2." },
  "enhance.maxAspectErrorPct": { label: "Largest aspect ratio error", unit: "%" },

  "masking.cropPaddingPct": { label: "Crop padding", unit: "%", hint: "Context around the masked area sent to the model.", section: "Compositing" },
  "masking.featherPx": { label: "Mask feather", unit: "px", hint: "Soft edge width when the edit is composited back.", section: "Compositing" },
  "masking.seamColorMatch": { label: "Match colours at the seam", section: "Compositing" },
  "masking.seamMaxShift": { label: "Largest seam colour shift", hint: "In levels, 0 to 255.", section: "Compositing" },
  "masking.seamBandPx": { label: "Seam band width", unit: "px", section: "Compositing" },
  "masking.maskThreshold": { label: "Mask threshold", hint: "Grey level (1 to 255) above which a mask pixel counts as inside.", section: "Compositing" },
  "masking.sharpnessRingPx": { label: "Sharpness ring width", unit: "px", hint: "Original pixels around the mask used to compare sharpness.", section: "Compositing" },
  "masking.qaMaxSidePx": { label: "Quality check image size", unit: "px", hint: "Images are scaled to this long side for the checks.", section: "Compositing" },
  "masking.sidecarUrl": { label: "Masking service address", hint: "The local Python service that finds heads and masks.", section: "Masking service" },
  "masking.headScoreMin": { label: "Lowest detection score", hint: "0 to 1. Lower finds more heads, and more false ones.", section: "Head detection" },
  "masking.headNmsIou": { label: "Overlap to merge detections", hint: "0 to 1.", section: "Head detection" },
  "masking.headMinWidthPct": { label: "Smallest head", unit: "% of page width", section: "Head detection" },
  "masking.headContainMax": { label: "Drop a head inside another at", hint: "A box this much inside a bigger head box (0.7 = 70%) is a part of that head found twice, such as the face or a hat's bell, so only the whole head is kept. Above 1 keeps both.", section: "Head detection" },
  "masking.headPadScale": { label: "Look again zoomed out", hint: "Besides the page itself, the detector looks at it centred on a grey canvas this many times bigger (3 = three times). It misses close-up heads that fill much of the page and finds them once they are smaller in the frame. 1 turns it off; on, detection takes about twice as long.", section: "Head detection" },
  "masking.headGrowPct": { label: "Grow head masks by", unit: "% of head height", hint: "So no hair is left outside the mask.", section: "Head detection" },
  "masking.headFacePointY": { label: "Face point", hint: "How far down each head box SAM is told the face is: 0.65 is a little below the middle. 0 uses the box alone, which can mask only a hat or the hair.", section: "Head detection" },
  "masking.castMatchMin": { label: "Lowest similarity to suggest", hint: "-1 to 1. Below it a head stays for you to tag.", section: "Cast matching" },
  "masking.castMatchMargin": { label: "Lead over the next character", hint: "0 to 1. A match must beat the runner-up by this much.", section: "Cast matching" },
  "masking.castLargestBoost": { label: "Boost for the largest head", hint: "The hero is often the largest head on a page.", section: "Cast matching" },
  "masking.castPagePenalty": { label: "Penalty for a repeat on one page", hint: "A character usually appears once per page.", section: "Cast matching" },
  "masking.castTuneMinTagged": { label: "Tagged heads needed to tune", hint: "Tuning on a few tags made matching worse in testing.", section: "Cast matching" },
  "masking.castClipKeepMin": { label: "Keep a touching head from", hint: "When a page opens, heads the child replaces are placed first. A head touching one already placed loses only the shared pixels, and is kept when at least this share is left (0.5 = half); less means it is the same head found twice.", section: "Cast matching" },
  "masking.castChildMaxYears": { label: "Child sheet up to", unit: "years", section: "Cast matching" },
  "masking.castTeenMaxYears": { label: "Teen sheet up to", unit: "years", hint: "Older ages use the adult sheet.", section: "Cast matching" },
  "masking.castProjectionDim": { label: "Tuning dimensions", section: "Cast matching" },
  "masking.castFitEpochs": { label: "Tuning passes", section: "Cast matching" },

  "qa.edgeSsimMin": { label: "Lowest structure similarity", hint: "Edge SSIM against the original, 0 to 1. Rejects a changed outline or pose." },
  "qa.seamDeltaMax": { label: "Largest seam colour difference", hint: "Colour difference (delta E) along the mask edge." },
  "qa.sharpnessRelMin": { label: "Lowest relative sharpness", hint: "The edit against the original around it; 1 is equally sharp." },
  "qa.visionScoreMin": { label: "Lowest judge score", hint: "1 to 10." },
  "qa.maxAutoRetries": { label: "Automatic retries", hint: "After these, the instance is flagged for review." },

  "queue.name": { label: "Queue name", hint: "The Redis queue the worker reads." },
  "queue.sceneConcurrency": { label: "Scenes rendered at once", hint: "1 to 8." },
  "orders.photoMinSidePx": { label: "Smallest photo side", unit: "px", hint: "A photo with a shorter side than this gets a warning.", section: "Photo check" },
  "orders.photoSharpnessMin": { label: "Sharpness from", hint: "Edge contrast; below this the photo is called blurry. A sharp phone photo measured 96, a slightly blurred one 42.", section: "Photo check" },
  "orders.photoFaceCheck": { label: "Look for the face", hint: "Uses the local masking service; warns when it finds no face or more than one.", section: "Photo check" },
  "orders.estimateRetryPct": { label: "Allowance for retries", unit: "%", hint: "Added to each order's estimate for candidates that fail QA and run again.", section: "Estimate" },

  "stories.artStyles": { label: "Art styles" },
  "stories.ageRanges": { label: "Age ranges", hint: "From-to in years, for example 3-5." },
  "stories.languages": { label: "Languages" },
  "stories.rtlLanguages": { label: "Right-to-left languages", hint: "Stories in these read right to left, so page 1 is on the right." },
  "stories.tags": { label: "Tags" },
  "stories.accentColors": { label: "Accent colours", hint: "Hex colours, for example #f97316." },
  "stories.pageSizes": { label: "Page sizes", hint: "One book page, width x height in millimetres, for example 300x270. A spread picture covers two pages." },
  "stories.longestName": { label: "Longest-name test", hint: "Every page's text is fitted with this name before publishing, and the preview can show it. A character with a name limit gets it cut to that many letters." },
  "stories.textSafeMm": { label: "Text safe margin", unit: "mm", hint: "Text boxes keep this far from the trimmed edge and from the fold of a spread. A box outside it is flagged before publishing." },
  "stories.printDpi": { label: "Print resolution", unit: "dpi", hint: "Art with fewer pixels than this per inch at print size is flagged when it is imported." },
  "stories.importMatchPt": { label: "PDF import: line tolerance", unit: "pt", hint: "When reading a designer's PDF, lines whose edges or baselines are this close line up (alignment, one line)." },
  "stories.importBoxGapLines": { label: "PDF import: paragraph gap", unit: "lines", hint: "Paragraphs closer than this many lines, in the same font and colour, become one text box." },
  "stories.importVectorDpi": { label: "PDF import: shape-only pages", unit: "dpi", hint: "A PDF page with no pictures (only shapes and colour) is drawn at this resolution." },
  "text.styles": { label: "Styles", hint: "Each style's font file (TTF or OTF), size, colour, glow and alignment." },
  "stories.gutterMm": { label: "Gutter", unit: "mm", hint: "The band centred on the fold of a spread that the binding hides. A face in it is flagged before publishing. Confirm with the printer." },
  "stories.shapeTolerance": { label: "Page shape tolerance", hint: "How far a picture's shape may be from the page (or spread) shape before it needs cropping; 0.03 is 3%." },

  "prompts.characterSheet": { label: "Character sheet", section: "Scene edits" },
  "prompts.ageSheet": { label: "Age sheet", section: "Scene edits" },
  "prompts.ageStageDesc.child": { label: "Child, for age sheets", section: "Scene edits" },
  "prompts.ageStageDesc.teen": { label: "Teen, for age sheets", section: "Scene edits" },
  "prompts.ageStageDesc.adult": { label: "Adult, for age sheets", section: "Scene edits" },
  "prompts.featureCard": { label: "Feature card", section: "Scene edits" },
  "prompts.sceneEditFront": { label: "Front view", section: "Scene edits" },
  "prompts.sceneEditSide": { label: "Side view", section: "Scene edits" },
  "prompts.sceneEditBack": { label: "Back view", section: "Scene edits" },
  "prompts.ageStageLine.child": { label: "Child line", hint: "Added to scene edits of a child.", section: "Scene edits" },
  "prompts.ageStageLine.teen": { label: "Teen line", hint: "Added to scene edits of a teenager.", section: "Scene edits" },
  "prompts.ageStageLine.adult": { label: "Adult line", hint: "Added to scene edits of an adult.", section: "Scene edits" },
  "prompts.retryHint": { label: "Retry hint", hint: "Added when a retry follows a failed check.", section: "Scene edits" },
  "prompts.addPerson": { label: "Added person", hint: "Paints a family member the art does not have into an empty zone.", section: "Scene edits" },
  "prompts.addPersonAnchor": { label: "Added person, default place", hint: "Used for {anchor} when the zone has no note of where they stand.", section: "Scene edits" },
  "prompts.judgeAddedPerson": { label: "Judge note for an added person", hint: "Added to the judge prompt, so a pasted-on look fails.", section: "Scene edits" },
  "prompts.styleNotes": { label: "Style notes", hint: "Filled in wherever a prompt says {style_notes}.", section: "Scene edits" },
  "prompts.storyStyleNotes": { label: "Story style note", hint: "Used instead of the style note for a story with an art style; {art_style} is that style.", section: "Scene edits" },
  "prompts.artText": { label: "Art text re-lettering", section: "Art text" },
  "prompts.ocr": { label: "Text read-back", section: "Art text" },
  "prompts.judge": { label: "Quality judge", section: "Checks and tools" },
  "prompts.maskSuggestCharacter": { label: "Head outline", section: "Checks and tools" },
  "prompts.enhance": { label: "Image studio: enhance", section: "Checks and tools" },
  "prompts.improvePrompt": { label: "Image studio: improve prompt", section: "Checks and tools" },
};

/** The label for a path, falling back to the key in words (only reached if a new setting has no entry yet). */
export function labelOf(path: string): string {
  return FIELD_META[path]?.label ?? (path.split(".").pop() ?? path).replace(/([A-Z])/g, " $1").toLowerCase();
}

/** The {variables} a prompt uses, from its text. */
export const promptVariables = (text: string) => [...new Set(text.match(/\{[a-z_]+\}/gi) ?? [])];
