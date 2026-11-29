import type { GoogleGenAI } from "@google/genai";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgeStage, View } from "../db/schema";
import type { M1Settings } from "../settings/schema";
import { generateCandidates, type CandidateGen } from "./candidates";
import { composite, type RepairOpts } from "./composite";
import { cropInstance, type CropBox } from "./crop";
import { promptFor } from "./edit";
import { fillTemplate, imagePart } from "./genai";
import { visionJudge } from "./judge";
import { binaryBBox, cropBinary, extractPng, isolateMaskedCrop, readMaskBinary } from "./maskops";
import { expandTemplate, readArtText } from "./ocr";
import { outlineCrop } from "./outline";
import { edgeSimilarity, outsideMaskDiff, seamDelta, sharpnessRatio } from "./qa";
import { isRepairable, repairOpts } from "./repair";
import { featureVars, type FeatureCard } from "./sheet";
import type { Schedule } from "./studio";
import { verdictFor, type QaScores, type Verdict } from "./verdict";

export interface RenderRecord {
  instanceId: string;
  version: number;
  candidate: number;
  status: "ok" | "failed_qa" | "rejected" | "error";
  qaScores: QaScores | null;
  qaReason: string | null;
  outputSize: string | null;
  outputPath: string | null;
  compositePath: string | null;
  costUsd: number;
  ms: number;
  selected: boolean;
  inputs: Record<string, unknown>;
  promptVersion: string;
  settingsVersion: number;
}

export interface Recorder {
  record(r: RenderRecord): Promise<number>;
  select(renderId: number): Promise<void>;
}

export interface InstanceDef {
  id: string;
  /** added_person paints a new person from the order into the masked background, where no one is drawn. */
  kind: "character" | "art_text" | "added_person";
  view: View;
  ageStage: AgeStage;
  mask: Buffer;
  originalWords?: string;
  newWordsTemplate?: string;
  /** Where the person stands, in words (the zone's anchor), for an added person. */
  anchor?: string;
  /** A character painted by another person of the order (a stand-in): the old person is removed and this one painted at their own height. */
  standIn?: boolean;
  /** The person's hair is long and the zone was grown to hold it: the prompt asks for the full length. */
  longHair?: boolean;
  /** The child this zone becomes, when an order personalises more than one character; otherwise the context's child. */
  person?: Pick<InstanceCtx, "sheets" | "featureCard" | "child" | "photo">;
}

export interface InstanceCtx {
  client: GoogleGenAI;
  settings: M1Settings;
  schedule: Schedule;
  original: Buffer;
  sheets: Partial<Record<AgeStage, Buffer>>;
  /** The person's own photo: the identity reference for an added person when Settings choose it over the sheet. */
  photo?: Buffer;
  featureCard: FeatureCard;
  /** `tag` is the character the child replaces, so art text written with its token ({dana}) reads the child's name too. */
  child: { name: string; gender: string; tag?: string };
  recorder: Recorder;
  /** When set, raw outputs and composite crops of every candidate are written here for inspection. */
  outDir: string | null;
}

export interface Picked {
  renderId: number;
  version: number;
  candidate: number;
  output: Buffer;
  box: CropBox;
  verdict: Verdict;
  compositeCropPath: string | null;
  /** Set when this pick is a repair: the page composite must use the same stronger corrections. */
  repair?: RepairOpts;
}

export interface InstanceResult {
  instanceId: string;
  status: "passed" | "flagged";
  rounds: number;
  attempts: number;
  costUsd: number;
  chosen: Picked | null;
  bestFailed: Picked | null;
  reasons: string[];
  expectedText: string | null;
}

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex").slice(0, 12);

export function expectedWords(inst: InstanceDef, child: { name: string; tag?: string }): string | null {
  return inst.kind === "art_text" && inst.newWordsTemplate ? expandTemplate(inst.newWordsTemplate, { hero: child.name, ...(child.tag ? { [child.tag]: child.name } : {}) }) : null;
}

function buildPrompt(inst: InstanceDef, ctx: InstanceCtx, expected: string | null, hint: string): string {
  const p = ctx.settings.prompts;
  if (inst.kind === "art_text") {
    return fillTemplate(p.artText, { old_words: inst.originalWords ?? "", new_words: expected ?? "" }) + hint;
  }
  const vars = { ...featureVars(ctx.featureCard, ctx.settings), name: ctx.child.name, gender: ctx.child.gender, view: inst.view };
  if (inst.kind === "added_person") {
    return fillTemplate(p.addPerson, { ...vars, stage_desc: p.ageStageDesc[inst.ageStage], anchor: inst.anchor?.trim() || p.addPersonAnchor }) + hint;
  }
  if (inst.standIn) return fillTemplate(p.standIn, { ...vars, stage_desc: p.ageStageDesc[inst.ageStage] }) + hint;
  const hair = inst.longHair ? `\n${fillTemplate(p.longHairLine, vars)}` : "";
  return `${fillTemplate(promptFor(inst.view, ctx.settings), vars)}\n${p.ageStageLine[inst.ageStage]}${hair}${hint}`;
}

interface Evaluated {
  gen: CandidateGen;
  status: RenderRecord["status"];
  verdict: Verdict;
  qa: QaScores | null;
  compositeCrop: Buffer | null;
  costUsd: number;
  repair?: RepairOpts;
}

/**
 * One instance: N candidates per round, QA on each, a new round (a new version) with the failure reasons as a
 * hint when none passes, and a flag after the last round. Every candidate is recorded.
 */
export async function processInstance(ctx: InstanceCtx, inst: InstanceDef): Promise<InstanceResult> {
  const { settings } = ctx;
  const m = await readMaskBinary(inst.mask, settings.masking.maskThreshold);
  const box = await cropInstance(ctx.original, inst.mask, { paddingPct: settings.masking.cropPaddingPct, maskThreshold: settings.masking.maskThreshold });
  const maskCrop = cropBinary(m.bin, m.width, box);
  const maskBox = binaryBBox(m.bin, m.width, m.height) as NonNullable<ReturnType<typeof binaryBBox>>;
  const origCrop = await extractPng(ctx.original, box);
  const sharpnessBaseline = await sharpnessRatio(origCrop, maskCrop, box.width, box.height, settings.masking);
  const outlined = await outlineCrop(origCrop, maskCrop, box.width, box.height);
  const usePhoto = (inst.kind === "added_person" || !!inst.standIn) && settings.generation.addedPersonReference === "photo" && !!ctx.photo;
  // The identity reference the model and the judge see: the age sheet, or for an added person the photo, so the
  // model paints them in the scene's own style instead of copying the sheet's flat drawing.
  const sheet = usePhoto ? ctx.photo : ctx.sheets[inst.ageStage] ?? ctx.sheets.child;
  const person = inst.kind !== "art_text";
  if (person && !sheet) throw new Error(`No character sheet for age stage "${inst.ageStage}"`);
  const expected = expectedWords(inst, ctx.child);
  if (inst.kind === "art_text" && !expected) throw new Error(`Art text instance ${inst.id} has no new-words template`);

  const rounds = 1 + settings.qa.maxAutoRetries;
  let cost = 0;
  let hint = "";
  let attempts = 0;
  const failed: { pick: Picked; reasons: string[] }[] = [];
  let prompt = "";

  const evaluate = async (gen: CandidateGen, repair?: RepairOpts): Promise<Evaluated> => {
    if (!gen.image) {
      const reason = gen.error ?? "no image returned";
      return { gen, status: "error", verdict: { pass: false, reasons: [reason], score: -1 }, qa: null, compositeCrop: null, costUsd: gen.costUsd };
    }
    const comp = await composite(ctx.original, gen.image.png, inst.mask, box, settings, { matchSkin: inst.kind === "character" && !inst.standIn, repair });
    if (!comp.ok) return { gen, status: "rejected", verdict: { pass: false, reasons: [comp.reason], score: -1 }, qa: null, compositeCrop: null, costUsd: repair ? 0 : gen.costUsd, repair };
    const compCrop = await extractPng(comp.image, box);
    const diff = await outsideMaskDiff(ctx.original, comp.image, inst.mask, settings.masking.maskThreshold);
    let extra = 0;
    let vision: QaScores["vision"] = null;
    let visionError: string | null = null;
    let ocr: QaScores["ocr"] = null;
    if (person) {
      try {
        const j = await ctx.schedule(() => visionJudge(ctx.client, { sheet: sheet as Buffer, originalCrop: origCrop, editedCrop: compCrop, featureCard: ctx.featureCard, view: inst.view, note: inst.kind === "added_person" ? settings.prompts.judgeAddedPerson : inst.standIn ? settings.prompts.judgeStandIn : undefined }, settings));
        vision = j.result;
        extra += j.costUsd;
      } catch (e) {
        visionError = e instanceof Error ? e.message : String(e);
      }
    } else {
      const pad = settings.qa.ocrPadPct / 100;
      const padX = Math.round(maskBox.width * pad), padY = Math.round(maskBox.height * pad);
      const left = Math.max(0, maskBox.left - padX), top = Math.max(0, maskBox.top - padY);
      const textBox = { left, top, width: Math.min(m.width - left, maskBox.width + 2 * padX), height: Math.min(m.height - top, maskBox.height + 2 * padY) };
      const textCrop = await isolateMaskedCrop(comp.image, m.bin, m.width, textBox, settings.qa.ocrMaskGrowPx);
      const read = await ctx.schedule(() => readArtText(ctx.client, settings, textCrop, expected as string));
      ocr = { expected: expected as string, exact: read.exact, reads: read.reads.map((r) => ({ model: r.model, text: r.text, error: r.error })) };
      extra += read.costUsd;
    }
    const qa: QaScores = {
      outsideIdentical: diff.identical,
      outsideDiffBytes: diff.differingBytes,
      edgeSsim: await edgeSimilarity(origCrop, compCrop, maskCrop, box.width, box.height, settings.masking),
      seamDelta: await seamDelta(compCrop, maskCrop, box.width, box.height, settings.masking),
      sharpnessRatio: await sharpnessRatio(compCrop, maskCrop, box.width, box.height, settings.masking),
      sharpnessBaseline,
      vision,
      visionError,
      ocr,
      adjust: {
        sharpenSigma: comp.sharp?.sigma ?? null,
        detailRatioBefore: comp.sharp && comp.sharp.origDetail > 0 ? comp.sharp.newDetail / comp.sharp.origDetail : null,
        skinShift: comp.skin?.shift ?? null,
        ...(comp.bodySkin ? { bodySkinShift: comp.bodySkin.shift } : {}),
      },
    };
    const verdict = verdictFor(person ? "character" : "art_text", qa, settings.qa);
    // A repair reuses the paid image: only its checks cost.
    return { gen, status: verdict.pass ? "ok" : "failed_qa", verdict, qa, compositeCrop: compCrop, costUsd: (repair ? 0 : gen.costUsd) + extra, repair };
  };

  const recordEv = async (ev: Evaluated, version: number, candidate: number, repairOf: number | null): Promise<{ renderId: number; pick: Picked } | null> => {
    attempts++;
    cost += ev.costUsd;
    let outputPath: string | null = null;
    let compositePath: string | null = null;
    if (ctx.outDir && ev.gen.image) {
      const dir = join(ctx.outDir, inst.id, `v${version}-c${candidate}${repairOf ? "-repair" : ""}`);
      await mkdir(dir, { recursive: true });
      outputPath = join(dir, "raw.png");
      await writeFile(outputPath, ev.gen.image.png);
      if (ev.compositeCrop) {
        compositePath = join(dir, "composite-crop.png");
        await writeFile(compositePath, ev.compositeCrop);
      }
    }
    const renderId = await ctx.recorder.record({
      instanceId: inst.id,
      version,
      candidate,
      status: ev.status,
      qaScores: ev.qa,
      qaReason: ev.verdict.reasons.join("; ") || null,
      outputSize: ev.gen.image ? `${ev.gen.image.width}x${ev.gen.image.height}` : null,
      outputPath,
      compositePath,
      costUsd: ev.costUsd,
      ms: repairOf ? 0 : ev.gen.ms,
      selected: false,
      inputs: { kind: inst.kind, standIn: !!inst.standIn, longHair: !!inst.longHair, reference: person ? (usePhoto ? "photo" : "sheet") : null, view: inst.view, ageStage: inst.ageStage, model: settings.models.sceneEdit, requestedSize: ev.gen.attempts.at(-1)?.size ?? null, cropBox: box, cropSha: sha(origCrop), sheetSha: sheet ? sha(sheet) : null, promptSha: sha(prompt), prompt, attempts: ev.gen.attempts, expectedText: expected, ...(repairOf ? { repairOf, repair: ev.repair } : {}) },
      promptVersion: `${settings.version}:${sha(prompt)}`,
      settingsVersion: settings.version,
    });
    if (!ev.gen.image) return null;
    return { renderId, pick: { renderId, version, candidate, output: ev.gen.image.png, box, verdict: ev.verdict, compositeCropPath: compositePath, ...(ev.repair ? { repair: ev.repair } : {}) } };
  };

  for (let version = 1; version <= rounds; version++) {
    prompt = buildPrompt(inst, ctx, expected, hint);
    const parts = [imagePart(origCrop), imagePart(outlined), ...(person && sheet ? [imagePart(sheet)] : []), { text: prompt }];
    const gens = await generateCandidates(ctx.client, settings, {
      model: settings.models.sceneEdit,
      parts,
      box,
      count: settings.generation.candidates,
      seedBase: settings.generation.seed == null ? null : settings.generation.seed + version * 100,
      schedule: ctx.schedule,
    });

    const evaluated = await Promise.all(gens.map((gen) => evaluate(gen)));

    const roundPicks: { ev: Evaluated; renderId: number; pick: Picked }[] = [];
    for (const ev of evaluated) {
      const r = await recordEv(ev, version, ev.gen.index + 1, null);
      if (r) roundPicks.push({ ev, ...r });
    }

    // Repair before retry: the best near-misses are composited again with stronger corrections and checked again.
    if (!roundPicks.some((r) => r.ev.verdict.pass) && settings.qa.repairEnabled) {
      const fixable = roundPicks.filter((r) => isRepairable(r.ev.qa, r.ev.verdict, settings.qa)).sort((a, b) => b.ev.verdict.score - a.ev.verdict.score).slice(0, settings.qa.repairPerRound);
      const opts = repairOpts(settings.qa);
      for (const [k, f] of fixable.entries()) {
        const ev = await evaluate(f.ev.gen, opts);
        const r = await recordEv(ev, version, gens.length + k + 1, f.renderId);
        if (r) roundPicks.push({ ev, ...r });
      }
    }

    const passing = roundPicks.filter((r) => r.ev.verdict.pass).sort((a, b) => b.ev.verdict.score - a.ev.verdict.score);
    if (passing[0]) {
      await ctx.recorder.select(passing[0].renderId);
      return { instanceId: inst.id, status: "passed", rounds: version, attempts, costUsd: cost, chosen: passing[0].pick, bestFailed: null, reasons: [], expectedText: expected };
    }
    for (const r of roundPicks) failed.push({ pick: r.pick, reasons: r.ev.verdict.reasons });
    const problems = [...new Set(evaluated.flatMap((e) => e.verdict.reasons))].slice(0, 4).join("; ");
    hint = problems ? `\n${fillTemplate(settings.prompts.retryHint, { problems })}` : "";
  }

  const best = failed.sort((a, b) => b.pick.verdict.score - a.pick.verdict.score)[0];
  return {
    instanceId: inst.id,
    status: "flagged",
    rounds,
    attempts,
    costUsd: cost,
    chosen: null,
    bestFailed: best?.pick ?? null,
    reasons: best?.reasons ?? ["no candidate produced an image"],
    expectedText: expected,
  };
}
