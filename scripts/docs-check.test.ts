import { describe, expect, it } from "bun:test";
import { commandTree, findProblems } from "./docs-check.js";

describe("commandTree", () => {
  it("resolves nested, lazy and promised subcommands", async () => {
    const tree = await commandTree({
      subCommands: {
        a: { subCommands: () => ({ b: {} }) },
        c: Promise.resolve({ subCommands: Promise.resolve({ d: {} }) }),
        e: {},
      },
    });
    expect(tree).toEqual({ a: { b: {} }, c: { d: {} }, e: {} });
  });

  it("is empty without subcommands", async () => {
    expect(await commandTree(undefined)).toEqual({});
  });
});

describe("documentation commands", () => {
  it("only invoke commands that exist in the cli", async () => {
    const { files, problems } = await findProblems();
    expect(files).toContain("README.md");
    expect(problems).toEqual([]);
  });
});
