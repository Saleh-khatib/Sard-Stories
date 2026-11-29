import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { runScene } from "../src/pipeline/scene";
import { ctxFor, fakeClient, memRecorder, testSettings } from "./fake";
import { ellipseMask, gradientScene, solid } from "./helpers";

describe("art text kept as drawn", () => {
  it("skips an art-text zone whose words do not change: no model call, the page stays identical", async () => {
    const settings = testSettings();
    const { client, calls } = await fakeClient();
    const original = await gradientScene(400, 300);
    const ctx = await ctxFor(settings, client, memRecorder(), await solid(64, 64, [200, 160, 120]));
    const out = await runScene(ctx, {
      id: "s",
      original,
      instances: [{ id: "num", kind: "art_text", view: "front", ageStage: "teen", mask: await ellipseMask(400, 300, 200, 150, 40, 30), originalWords: "26", newWordsTemplate: "26" }],
      fixedMasks: [],
    });
    expect(calls.length).toBe(0);
    expect(out.flagged).toEqual([]);
    expect(out.results).toEqual([]);
    const [a, b] = await Promise.all([sharp(original).raw().toBuffer(), sharp(out.image).raw().toBuffer()]);
    expect(a.equals(b)).toBe(true);
  });
});
