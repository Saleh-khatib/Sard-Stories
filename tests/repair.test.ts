import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { composite } from "../src/pipeline/composite";
import { outsideMaskDiff } from "../src/pipeline/qa";
import { isRepairable, repairOpts } from "../src/pipeline/repair";
import type { InstanceDef } from "../src/pipeline/render";
import { runScene } from "../src/pipeline/scene";
import { rgbToLab } from "../src/pipeline/skintone";
import type { QaScores, Verdict } from "../src/pipeline/verdict";
import { M1SettingsSchema } from "../src/settings/schema";
import { ctxFor, fakeClient, memRecorder, testSettings } from "./fake";
import { ellipseMask, gradientScene, solid } from "./helpers";

const settings = M1SettingsSchema.parse({});

function scores(over: Partial<QaScores> = {}, vision: Partial<NonNullable<QaScores["vision"]>> = {}): QaScores {
  return {
    outsideIdentical: true,
    outsideDiffBytes: 0,
    edgeSsim: 0.8,
    seamDelta: 5,
    sharpnessRatio: 1,
    sharpnessBaseline: 1,
    vision: { likeness: 9, featureMatch: 8, styleMatch: 7, overall: 6, artifacts: [], extraFaces: false, pass: false, reason: "The face skin tone is significantly warmer than the visible arm.", ...vision },
    visionError: null,
    ocr: null,
    ...over,
  };
}
const failed: Verdict = { pass: false, reasons: ["vision score 6 < 8"], score: 6 };

describe("isRepairable", () => {
  it("repairs a good likeness that failed only on skin tone, a seam or a halo", () => {
    expect(isRepairable(scores(), failed, settings.qa)).toBe(true);
    expect(isRepairable(scores({}, { reason: "The head has a prominent white halo." }), failed, settings.qa)).toBe(true);
    expect(isRepairable(scores({ seamDelta: 30 }, { pass: true, overall: 9, reason: "good" }), { pass: false, reasons: ["visible seam (30.0 > 16)"], score: 9 }, settings.qa)).toBe(true);
  });

  it("never repairs a wrong drawing, a weak likeness, extra faces or pixels changed outside the mask", () => {
    expect(isRepairable(scores({}, { reason: "The gaze direction differs from the original pose and the skin is warmer." }), failed, settings.qa)).toBe(false);
    expect(isRepairable(scores({}, { reason: "The hair is abruptly cut off on the right side." }), failed, settings.qa)).toBe(false);
    expect(isRepairable(scores({}, { likeness: 5 }), failed, settings.qa)).toBe(false);
    expect(isRepairable(scores({}, { extraFaces: true }), failed, settings.qa)).toBe(false);
    expect(isRepairable(scores({ outsideIdentical: false }), failed, settings.qa)).toBe(false);
    expect(isRepairable(scores({}, { reason: "Looks wrong." }), failed, settings.qa)).toBe(false);
    expect(isRepairable(scores({ sharpnessRatio: 0.2 }), failed, settings.qa)).toBe(false);
    expect(isRepairable(scores(), failed, { ...settings.qa, repairEnabled: false })).toBe(false);
    expect(isRepairable(scores(), { pass: true, reasons: [], score: 9 }, settings.qa)).toBe(false);
  });
});

describe("body-skin repair", () => {
  const W = 200, H = 260;
  const BG: [number, number, number] = [70, 100, 140]; // blue-grey wall, not skin
  const FACE: [number, number, number] = [205, 140, 100]; // the original face
  const ARM: [number, number, number] = [180, 115, 80]; // the character's arm, below the head, kept from the page
  const NEW: [number, number, number] = [240, 190, 170]; // the model's paler new face
  const draw = (face: [number, number, number]) => {
    const px = Buffer.alloc(W * H * 3);
    for (let i = 0; i < W * H; i++) {
      const x = i % W, y = Math.floor(i / W);
      const c = (x - 100) ** 2 + (y - 90) ** 2 < 50 ** 2 ? face : y > 170 && x > 60 && x < 140 ? ARM : BG;
      px.set(c, i * 3);
    }
    return sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
  };
  const mask = () => sharp(Buffer.from(`<svg width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="black"/><circle cx="100" cy="90" r="65" fill="white"/></svg>`)).png().toBuffer();
  const box = { left: 0, top: 0, width: W, height: H, ratio: "1:1" } as never;
  const faceAt = async (png: Buffer) => {
    const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const o = (90 * W + 100) * 3;
    return [data[o]!, data[o + 1]!, data[o + 2]!] as [number, number, number];
  };
  const dE = (a: [number, number, number], b: [number, number, number]) => {
    const p = rgbToLab(...a), q = rgbToLab(...b);
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  };

  it("moves the new face towards the character's own arm skin, inside the mask only", async () => {
    const s = { ...settings, masking: { ...settings.masking, skinToneMatch: false, sharpnessMatch: false, driftMatch: false } };
    const [original, out, m] = await Promise.all([draw(FACE), draw(NEW), mask()]);
    const plain = await composite(original, out, m, box, s, { matchSkin: true });
    const fixed = await composite(original, out, m, box, s, { matchSkin: true, repair: repairOpts({ ...settings.qa, repairBodySkin: true }) });
    if (!plain.ok || !fixed.ok) throw new Error("composite failed");
    expect(fixed.bodySkin?.shift).not.toBeNull();
    expect(dE(await faceAt(fixed.image), ARM)).toBeLessThan(dE(await faceAt(plain.image), ARM) - 5);
    expect((await outsideMaskDiff(original, fixed.image, m, settings.masking.maskThreshold)).identical).toBe(true);
  });
});

describe("repair before retry", () => {
  const W = 900, H = 600;
  const sheet = () => solid(300, 200, [200, 160, 120]);
  const head = async (): Promise<InstanceDef> => ({ id: "panel-a", kind: "character", view: "front", ageStage: "child", mask: await ellipseMask(W, H, 150, 150, 60, 75) });

  it("repairs a near miss without paying for a new image, records it and uses it on the page", async () => {
    const original = await gradientScene(W, H);
    const { client, calls } = await fakeClient({ judgePass: (n) => n >= 1, judgeFields: (n) => (n === 0 ? { likeness: 8, reason: "The face skin tone is warmer than the arms." } : {}) });
    const rec = memRecorder();
    const out = await runScene(await ctxFor(testSettings({ candidates: 1, maxAutoRetries: 1 }), client, rec, await sheet()), { id: "s", original, instances: [await head()], fixedMasks: [] });
    expect(out.results[0]?.status).toBe("passed");
    expect(out.results[0]?.rounds).toBe(1);
    expect(calls.filter((c) => c.kind === "image")).toHaveLength(1);
    expect(rec.records).toHaveLength(2);
    expect(rec.records[1]).toMatchObject({ version: 1, candidate: 2, status: "ok" });
    expect(rec.records[1]?.inputs.repairOf).toBe(1);
    expect(rec.records[1]!.costUsd).toBeLessThan(rec.records[0]!.costUsd);
    expect(rec.selected).toEqual([2]);
    expect(out.results[0]?.chosen?.repair).toBeDefined();
  });

  it("regenerates instead when the drawing itself is wrong", async () => {
    const original = await gradientScene(W, H);
    const { client, calls } = await fakeClient({ judgePass: (n) => n >= 1, judgeFields: (n) => (n === 0 ? { likeness: 8, reason: "The gaze direction does not match the original pose." } : {}) });
    const rec = memRecorder();
    const out = await runScene(await ctxFor(testSettings({ candidates: 1, maxAutoRetries: 1 }), client, rec, await sheet()), { id: "s", original, instances: [await head()], fixedMasks: [] });
    expect(out.results[0]?.status).toBe("passed");
    expect(out.results[0]?.rounds).toBe(2);
    expect(calls.filter((c) => c.kind === "image")).toHaveLength(2);
    expect(rec.records.some((r) => r.inputs.repairOf)).toBe(false);
  });

  it("places the best failed attempt on the page for review when it scored well enough, and keeps the original when it did not", async () => {
    const original = await gradientScene(W, H);
    const inst = await head();
    const run = async (overall: number) => {
      const { client } = await fakeClient({ judgePass: () => false, judgeFields: () => ({ overall, likeness: 4, reason: "Looks wrong." }) });
      return runScene(await ctxFor(testSettings({ candidates: 1, maxAutoRetries: 1 }), client, memRecorder(), await sheet()), { id: "s", original, instances: [inst], fixedMasks: [] });
    };
    const before = await sharp(original).raw().toBuffer();
    const good = await run(6);
    expect(good.status).toBe("flagged");
    expect(good.flagged[0]?.reason).toMatch(/^best attempt placed for review/);
    expect((await sharp(good.image).raw().toBuffer()).equals(before)).toBe(false);
    expect((await outsideMaskDiff(original, good.image, inst.mask, settings.masking.maskThreshold)).identical).toBe(true);
    const bad = await run(3);
    expect(bad.flagged[0]?.reason).not.toMatch(/best attempt/);
    expect((await sharp(bad.image).raw().toBuffer()).equals(before)).toBe(true);
  });
});
