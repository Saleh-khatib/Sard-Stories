import { describe, expect, it } from "vitest";
import { project, stageForAge, suggestCast, type CastHead } from "../src/pipeline/cast";

const h = (id: string, embedding: number[], castId: string | null = null, ignored = false): CastHead => ({ id, embedding, castId, ignored });

describe("suggestCast", () => {
  const heads = [
    h("seedA", [1, 0, 0], "hero"),
    h("seedB", [0, 1, 0], "dad"),
    h("a1", [0.95, 0.1, 0]),
    h("b1", [0.05, 0.99, 0]),
    h("far", [0, 0, 1]),
    h("between", [0.7, 0.7, 0]),
    h("skip", [1, 0, 0], null, true),
  ];
  const out = Object.fromEntries(suggestCast(heads, { min: 0.55, margin: 0.04 }).map((s) => [s.headId, s]));

  it("suggests the closest cast member", () => {
    expect(out.a1!.castId).toBe("hero");
    expect(out.b1!.castId).toBe("dad");
  });
  it("leaves heads far from every seed unassigned", () => {
    expect(out.far!.castId).toBeNull();
  });
  it("refuses when two characters are too close to call", () => {
    expect(out.between!.castId).toBeNull();
  });
  it("ignores confirmed and ignored heads", () => {
    expect(out.seedA).toBeUndefined();
    expect(out.skip).toBeUndefined();
  });
  it("applies a learned projection", () => {
    // the projection swaps axes 0 and 1, so "a1" now looks like dad's seed
    const swap = [[0, 1], [1, 0], [0, 0]];
    expect(project([1, 0, 0], swap)).toEqual([0, 1]);
    const r = suggestCast([h("s", [1, 0, 0], "x"), h("q", [1, 0, 0])], { min: 0.5, margin: 0, projection: swap });
    expect(r[0]!.castId).toBe("x");
  });

  it("favours the largest head on a page and one head per page", () => {
    const base: CastHead[] = [
      h("seed", [1, 0, 0], "hero"),
      { ...h("big", [0.8, 0.6, 0]), pageId: "P1", area: 900 },
      { ...h("small", [0.82, 0.58, 0]), pageId: "P1", area: 100 },
      { ...h("alone", [0.8, 0.6, 0]), pageId: "P2", area: 100 },
    ];
    const without = Object.fromEntries(suggestCast(base, { min: 0.5, margin: 0 }).map((s) => [s.headId, s]));
    expect(without.small!.score).toBeGreaterThan(without.big!.score - 0.05);
    const withPriors = Object.fromEntries(suggestCast(base, { min: 0.8, margin: 0, largestBoost: 0.2, pagePenalty: 0.2 }).map((s) => [s.headId, s]));
    expect(withPriors.big!.castId).toBe("hero"); // 0.8 + 0.2 boost
    expect(withPriors.small!.castId).toBeNull(); // not the page's best match for the hero
    expect(withPriors.alone!.castId).toBe("hero"); // the only head on its page is also its largest, so it is boosted
  });
});

describe("stageForAge", () => {
  const o = { childMaxYears: 12, teenMaxYears: 19 };
  it("maps years to the age sheet", () => {
    expect(stageForAge(7, o)).toBe("child");
    expect(stageForAge(12, o)).toBe("child");
    expect(stageForAge(13, o)).toBe("teen");
    expect(stageForAge(19, o)).toBe("teen");
    expect(stageForAge(35, o)).toBe("adult");
    expect(stageForAge(null, o)).toBeNull();
  });
});
