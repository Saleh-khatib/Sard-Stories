import { z } from "zod";

/**
 * A wizard is a list of steps. Each step is data: its id, type, title and what it asks for. The screens read the
 * config, so steps can be reordered, added or removed without touching UI code. Titles may use {name}.
 */

const Base = {
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  /** Short name for progress, history and the review's Edit links. */
  label: z.string().min(1),
  skippable: z.boolean().default(false),
  /** "card": one focused task in the middle of the screen; "fullscreen": a workspace. */
  layout: z.enum(["card", "fullscreen"]).default("card"),
  /** Show the step only when an earlier answer has this value. */
  showIf: z.object({ field: z.string(), equals: z.unknown() }).optional(),
};

/** Where a choice's options come from: a list in Settings (Stories tab), or written out here. */
export const OptionsSource = z.union([
  z.object({ from: z.string() }),
  z.array(z.object({ value: z.string(), label: z.string(), description: z.string().optional() })),
]);

export const StepSchema = z.discriminatedUnion("type", [
  z.object({ ...Base, type: z.literal("text"), field: z.string(), placeholder: z.string().optional(), maxLength: z.number().int().positive().default(80) }),
  z.object({ ...Base, type: z.literal("pages") }),
  z.object({
    ...Base, type: z.literal("choice"), field: z.string(), options: OptionsSource,
    multiple: z.boolean().default(false),
    /** Single choices move on by themselves after this pause, so the operator sees what they picked. */
    autoAdvanceMs: z.number().int().min(0).optional(),
    display: z.enum(["cards", "swatches", "chips"]).default("cards"),
  }),
  z.object({ ...Base, type: z.literal("workspace"), workspace: z.enum(["mapping"]) }),
  z.object({ ...Base, type: z.literal("texts") }),
  z.object({ ...Base, type: z.literal("review"), sections: z.array(z.object({ label: z.string(), stepId: z.string() })) }),
  z.object({ ...Base, type: z.literal("preview") }),
]);
export type Step = z.infer<typeof StepSchema>;
export type StepInput = z.input<typeof StepSchema>;

/** A whole wizard, checked: unique ids, and every review link and showIf pointing at a real step. */
export const WizardSchema = z.array(StepSchema).min(1).superRefine((steps, ctx) => {
  const ids = steps.map((s) => s.id);
  ids.forEach((id, i) => { if (ids.indexOf(id) !== i) ctx.addIssue({ code: "custom", message: `Step id "${id}" is used twice` }); });
  for (const s of steps) {
    if (s.type === "review") for (const sec of s.sections) if (!ids.includes(sec.stepId)) ctx.addIssue({ code: "custom", message: `Review links to a missing step "${sec.stepId}"` });
  }
});
