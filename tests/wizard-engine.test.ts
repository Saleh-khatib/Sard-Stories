import { describe, expect, it } from "vitest";
import { fill, neighbours, progress, stepOrFirst, visibleSteps } from "../src/wizard/engine";
import { STORY_STEPS } from "../src/wizard/story-steps";
import { WizardSchema } from "../src/wizard/types";

const steps = WizardSchema.parse([
  { id: "name", type: "text", field: "name", label: "Name", title: "Name it" },
  { id: "kind", type: "choice", field: "kind", label: "Kind", title: "Kind?", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }], autoAdvanceMs: 300 },
  { id: "extra", type: "text", field: "extra", label: "Extra", title: "Only for b", showIf: { field: "kind", equals: "b" } },
  { id: "done", type: "review", label: "Check", title: "Check {name}", sections: [{ label: "Name", stepId: "name" }] },
]);

describe("wizard engine", () => {
  it("shows a step only when its condition holds, and counts only the steps shown", () => {
    expect(visibleSteps(steps, { kind: "a" }).map((s) => s.id)).toEqual(["name", "kind", "done"]);
    expect(progress(steps, { kind: "a" }, "done")).toMatchObject({ n: 3, total: 3, text: "Step 3 of 3" });
    expect(progress(steps, { kind: "b" }, "done")).toMatchObject({ n: 4, total: 4 });
    expect(neighbours(steps, { kind: "b" }, "kind")).toMatchObject({ prev: { id: "name" }, next: { id: "extra" } });
    expect(neighbours(steps, {}, "done").next).toBeNull();
  });

  it("resumes at a saved step, or starts at the first", () => {
    expect(stepOrFirst(steps, {}, "done").id).toBe("done");
    expect(stepOrFirst(steps, {}, "nope").id).toBe("name");
    expect(stepOrFirst(steps, { kind: "a" }, "extra").id).toBe("name");
  });

  it("fills {name} in titles", () => {
    expect(fill("Check {name}", { name: " Soccer Star " })).toBe("Check Soccer Star");
    expect(fill("Check {name}", {})).toBe("Check your story");
  });

  it("refuses a wizard with a repeated id or a review link to nowhere", () => {
    expect(() => WizardSchema.parse([{ id: "a", type: "pages", label: "A", title: "A" }, { id: "a", type: "preview", label: "B", title: "B" }])).toThrow(/used twice/);
    expect(() => WizardSchema.parse([{ id: "r", type: "review", label: "R", title: "R", sections: [{ label: "X", stepId: "x" }] }])).toThrow(/missing step/);
  });

  it("has a valid Create Story wizard: one task per step, settings as auto-advancing choices, mapping full screen", () => {
    expect(STORY_STEPS.map((s) => s.id)).toEqual(["name", "pages", "art-style", "age", "language", "accent", "tags", "mapping", "text", "review", "preview"]);
    expect(STORY_STEPS.filter((s) => s.type === "choice" && !s.multiple).every((s) => s.type === "choice" && s.autoAdvanceMs === 300)).toBe(true);
    expect(STORY_STEPS.find((s) => s.id === "mapping")!.layout).toBe("fullscreen");
  });
});

import { answersOf, applyAnswer } from "../src/wizard/story-answers";
import { StorySettingsSchema } from "../src/stories/snapshot";

describe("story answers", () => {
  it("reads answers from settings and writes each answer back", () => {
    const s = StorySettingsSchema.parse({});
    let next = applyAnswer(s, "ageRange", "3-5", ["Arabic"]);
    next = applyAnswer(next, "language", "Arabic", ["Arabic"]);
    next = applyAnswer(next, "tags", ["Sport", "Family"], ["Arabic"]);
    expect(next).toMatchObject({ ageMin: 3, ageMax: 5, language: "Arabic", readingDirection: "rtl", tags: ["Sport", "Family"] });
    expect(applyAnswer(next, "language", "English", ["Arabic"]).readingDirection).toBe("ltr");
    expect(answersOf("Moon", next)).toEqual({ name: "Moon", artStyle: "", ageRange: "3-5", language: "Arabic", accentColor: "", tags: ["Sport", "Family"] });
  });
});
