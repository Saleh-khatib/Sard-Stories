import { describe, expect, it } from "vitest";
import { paintedZones } from "../src/orders/service";
import type { AgeStage } from "../src/db/schema";

const z = (id: string, sceneId: string, slotKey: string, kind: string, ageStage: AgeStage) => ({ id, sceneId, slotKey, kind, ageStage });
// p11: hero, Dad, Mum and an added Sister; p13: hero, Mum, Dad.
const zones = [
  z("p11-hero", "p11", "saleh", "character", "child"), z("p11-dad", "p11", "dad", "character", "adult"), z("p11-mum", "p11", "mum", "character", "adult"), z("p11-sis", "p11", "sister", "added_person", "teen"),
  z("p13-hero", "p13", "saleh", "character", "child"), z("p13-mum", "p13", "mum", "character", "adult"), z("p13-dad", "p13", "dad", "character", "adult"),
  z("p13-text", "p13", "saleh", "art_text", "child"),
];
const own = (standIn: boolean) => ({
  owners: new Map([["saleh", "saleh"], ["mum", "mum"], ["sister", "sister"], ...(standIn ? [["dad", "sister"] as [string, string]] : [])]),
  stoodIn: new Set(standIn ? ["dad"] : []),
});

describe("stand-ins", () => {
  it("without a stand-in, a kept character is left as drawn and added people are painted", () => {
    const p = paintedZones(zones, own(false));
    expect(p.map((x) => x.id)).toEqual(["p11-hero", "p11-mum", "p11-sis", "p13-hero", "p13-mum", "p13-text"]);
  });

  it("paints the stand-in at their own age, once per page", () => {
    const p = paintedZones(zones, own(true));
    const byId = new Map(p.map((x) => [x.id, x]));
    // Sister stands in for Dad on both pages, at her own age (teen), not Dad's (adult).
    expect(byId.get("p11-dad")).toMatchObject({ owner: "sister", stage: "teen" });
    expect(byId.get("p13-dad")).toMatchObject({ owner: "sister", stage: "teen" });
    // On p11 she is already in Dad's place, so the added Sister is left out: she does not appear twice.
    expect(byId.has("p11-sis")).toBe(false);
    expect(byId.get("p11-mum")).toMatchObject({ owner: "mum", stage: "adult" });
    expect(byId.get("p13-text")).toMatchObject({ owner: "saleh" });
  });
});
