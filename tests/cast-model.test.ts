import { describe, expect, it } from "vitest";
import type { Cast, Head } from "../src/components/cast/data";
import { byPage, countAll, people, range, targets } from "../src/components/cast/model";

const c = (id: string, parentId: string | null = null): Cast => ({ id, name: id, tag: id, parentId, ageYears: null, ageStage: null, notes: null });
const h = (id: string, page: number, o: Partial<Head> = {}): Head => ({ id, page, box: [0, 0, 1, 1], cropUrl: "", castId: null, suggestedCastId: null, suggestedScore: null, ignored: false, note: null, ...o });

describe("cast model", () => {
  it("tags to ages when a person has them, and numbers the first nine targets", () => {
    const list = people([c("saleh"), c("saleh7", "saleh"), c("saleh16", "saleh"), c("dad"), ...Array.from({ length: 8 }, (_, i) => c(`x${i}`))]);
    const t = targets(list);
    expect(t.slice(0, 3).map((x) => x.cast.id)).toEqual(["saleh7", "saleh16", "dad"]);
    expect(t[0]!.colour).toBe(t[1]!.colour);
    expect(t[0]!.colour).not.toBe(t[2]!.colour);
    expect(t.map((x) => x.key)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, null, null]);
  });

  it("counts each filter the way the grid shows it", () => {
    const heads = [h("a", 1), h("b", 1, { suggestedCastId: "dad" }), h("c", 2, { castId: "dad" }), h("d", 2, { ignored: true })];
    expect(countAll(heads)).toEqual({ todo: 2, suggested: 1, tagged: 1, ignored: 1, all: 4 });
  });

  it("groups heads by page in page order", () => {
    expect(byPage([h("a", 3), h("b", 1), h("c", 3)]).map((g) => [g.page, g.heads.map((x) => x.id)])).toEqual([[1, ["b"]], [3, ["a", "c"]]]);
  });

  it("selects a range in either direction", () => {
    const order = ["a", "b", "c", "d"];
    expect(range(order, "b", "d")).toEqual(["b", "c", "d"]);
    expect(range(order, "d", "b")).toEqual(["b", "c", "d"]);
    expect(range(order, "zz", "c")).toEqual(["c"]);
  });
});
