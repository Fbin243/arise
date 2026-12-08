import { describe, expect, it } from "bun:test";
import { isValidSubject, needsReproducingTest, subjectOf, typeOf } from "./commit-msg.js";

describe("commit message", () => {
  it("accepts conventional subjects", () => {
    expect(isValidSubject("feat: add pack install")).toBe(true);
    expect(isValidSubject("fix(core): stop double settle")).toBe(true);
    expect(isValidSubject("fix(sdk): address process ownership for #104")).toBe(true);
    expect(isValidSubject("refactor(core)!: drop engine facts")).toBe(true);
    expect(isValidSubject('Revert "feat: x"')).toBe(true);
    expect(isValidSubject("Merge branch 'main'")).toBe(true);
  });

  it("rejects everything else", () => {
    expect(isValidSubject("update stuff")).toBe(false);
    expect(isValidSubject("quest: #104")).toBe(false);
    expect(isValidSubject("quest: address review")).toBe(false);
    expect(isValidSubject("feat:missing space")).toBe(false);
    expect(isValidSubject("Feat: capitalised")).toBe(false);
    expect(isValidSubject("fix(): empty scope")).toBe(false);
    expect(isValidSubject("")).toBe(false);
  });

  it("takes the first non comment line as the subject", () => {
    expect(subjectOf("# note\n\nfix: a bug\n\nbody")).toBe("fix: a bug");
    expect(typeOf("fix(core): a")).toBe("fix");
  });

  it("asks for a test only on fix commits without one", () => {
    expect(needsReproducingTest("fix: a", ["packages/core/src/a.ts"])).toBe(true);
    expect(needsReproducingTest("fix: a", ["packages/core/src/a.ts", "packages/core/src/a.test.ts"])).toBe(false);
    expect(needsReproducingTest("feat: a", ["packages/core/src/a.ts"])).toBe(false);
  });
});
