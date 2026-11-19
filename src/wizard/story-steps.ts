import { WizardSchema, type StepInput } from "./types";

/**
 * The Create Story wizard. Option lists come from Settings (Stories tab), so a new art style or language needs no
 * code change. Each step saves as soon as it is answered; leaving and coming back resumes at the step it stopped on.
 */
const STEPS: StepInput[] = [
  { id: "name", type: "text", field: "name", label: "Name", title: "What is the story called?", subtitle: "Use the title on the cover. You can change it later.", placeholder: "For example Soccer Star" },
  { id: "pages", type: "pages", label: "Pages", title: "Add the pages", subtitle: "Lossless PNG, one image per page or per spread across two pages. Drag to put them in reading order." },
  { id: "art-style", type: "choice", field: "artStyle", label: "Art style", title: "What is the art style?", options: { from: "artStyles" }, autoAdvanceMs: 300 },
  { id: "age", type: "choice", field: "ageRange", label: "Age", title: "Who is it for?", subtitle: "The age of the child reading it.", options: { from: "ageRanges" }, autoAdvanceMs: 300 },
  { id: "language", type: "choice", field: "language", label: "Language", title: "Which language is it in?", options: { from: "languages" }, autoAdvanceMs: 300 },
  { id: "accent", type: "choice", field: "accentColor", label: "Accent colour", title: "Pick an accent colour", subtitle: "Used for the story's card and covers in the Library.", options: { from: "accentColors" }, display: "swatches", autoAdvanceMs: 300, skippable: true },
  { id: "tags", type: "choice", field: "tags", label: "Tags", title: "Add some tags", subtitle: "They help find the story in the Library. Pick any.", options: { from: "tags" }, multiple: true, display: "chips", skippable: true },
  { id: "mapping", type: "workspace", workspace: "mapping", label: "Characters", layout: "fullscreen", title: "Map the characters", subtitle: "Mark where each character is on every page, so only those areas change." },
  { id: "text", type: "texts", label: "Story text", title: "Write the story text", subtitle: "Add the words for each page. The characters' names and genders are variables, filled in for each child.", skippable: true },
  { id: "review", type: "review", label: "Check", title: "Check {name}", subtitle: "Everything in one place before publishing.", sections: [
    { label: "Name", stepId: "name" }, { label: "Pages", stepId: "pages" }, { label: "Settings", stepId: "art-style" },
    { label: "Characters", stepId: "mapping" }, { label: "Story text", stepId: "text" },
  ] },
  { id: "preview", type: "preview", label: "Publish", title: "Read {name} through", subtitle: "Turn the pages as a reader will. Publishing saves a new version and makes it live." },
];

export const STORY_STEPS = WizardSchema.parse(STEPS);
