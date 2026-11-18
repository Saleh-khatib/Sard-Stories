import { describe, expect, it } from "vitest";
import { openMemoryDb } from "../src/db/client";
import { changedPaths, getAt, leafPaths, setAt } from "../src/settings/diff";
import { listVersions, loadSettings, restoreVersion, saveSettings } from "../src/settings/load";
import { ATOMIC_PATHS, FIELD_META, promptVariables } from "../src/settings/meta";
import { M1SettingsSchema, SETTINGS_TABS } from "../src/settings/schema";

const defaults = M1SettingsSchema.parse({});

describe("settings wording", () => {
  it("has a label for every setting, and no label for a setting that does not exist", () => {
    const paths = leafPaths(defaults, ATOMIC_PATHS).filter((p) => p !== "version");
    expect(paths.filter((p) => !FIELD_META[p])).toEqual([]);
    expect(Object.keys(FIELD_META).filter((p) => !paths.includes(p))).toEqual([]);
    expect(new Set(paths.map((p) => p.split(".")[0]))).toEqual(new Set(SETTINGS_TABS));
  });

  it("finds the variables in a prompt", () => {
    expect(promptVariables("Draw {name} ({gender}) like {name}")).toEqual(["{name}", "{gender}"]);
  });
});

describe("settings diff", () => {
  it("reads, writes and compares by path without changing the original", () => {
    const next = setAt(defaults, "generation.sizeRule.maxLongSideFor1K", 900);
    expect(getAt(next, "generation.sizeRule.maxLongSideFor1K")).toBe(900);
    expect(defaults.generation.sizeRule.maxLongSideFor1K).toBe(1024);
    expect(changedPaths(defaults, next, ATOMIC_PATHS)).toEqual(["generation.sizeRule.maxLongSideFor1K"]);
    const priced = setAt(next, "models.prices", { ...defaults.models.prices, "new-model": { inputPerM: 1, outputImagePerM: 2, outputTextPerM: 3 } });
    expect(changedPaths(next, priced, ATOMIC_PATHS)).toEqual(["models.prices"]);
    expect(changedPaths(defaults, { ...defaults, version: 99 }, ATOMIC_PATHS)).toEqual([]);
  });
});

describe("settings versions", () => {
  it("lists what each version changed and restores an old one as a new version", async () => {
    const db = await openMemoryDb();
    const v1 = await loadSettings(db);
    const v2 = await saveSettings(setAt(v1, "qa.visionScoreMin", 7), db, "looser judge");
    const v3 = await saveSettings(setAt(setAt(v2, "qa.visionScoreMin", 9), "generation.temperature", 0.4), db);
    let list = await listVersions(10, db);
    expect(list.map((v) => [v.version, v.active, v.changed])).toEqual([
      [v3.version, true, ["generation.temperature", "qa.visionScoreMin"]],
      [v2.version, false, ["qa.visionScoreMin"]],
      [v1.version, false, []],
    ]);
    expect(list[1]!.note).toBe("looser judge");

    const back = await restoreVersion(v2.version, db);
    expect(back.version).toBeGreaterThan(v3.version);
    expect(back.qa.visionScoreMin).toBe(7);
    expect(back.generation.temperature).toBe(v1.generation.temperature);
    list = await listVersions(10, db);
    expect(list[0]).toMatchObject({ version: back.version, active: true, note: `restored from version ${v2.version}` });
    expect((await loadSettings(db)).version).toBe(back.version);
    await expect(restoreVersion(9999, db)).rejects.toThrow(/not found/);
  });
});
