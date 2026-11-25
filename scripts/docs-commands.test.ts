import { describe, expect, it } from "bun:test";
import { type CommandTree, checkDocument, checkInvocation, extractInvocations } from "./docs-commands.js";

const tree: CommandTree = {
  daemon: {},
  status: {},
  repo: { add: {}, list: {} },
  pack: { add: {} },
};

describe("extractInvocations", () => {
  it("reads fenced lines and inline code that start with arise", () => {
    const markdown = [
      "Run `arise repo add /tmp/x` then more prose about arise supports things.",
      "```bash",
      "arise daemon",
      "$ arise status # list",
      "echo hi | arise pack add x",
      "bun run check",
      "```",
      "`bun test` and `arise status && echo ok`",
    ].join("\n");
    expect(extractInvocations("a.md", markdown)).toEqual([
      { file: "a.md", line: 1, words: ["repo", "add", "/tmp/x"] },
      { file: "a.md", line: 3, words: ["daemon"] },
      { file: "a.md", line: 4, words: ["status"] },
      { file: "a.md", line: 8, words: ["status"] },
    ]);
  });

  it("ignores prose outside code", () => {
    expect(extractInvocations("a.md", "arise supports plugins\nSee `bun run arise`")).toEqual([]);
  });
});

describe("checkInvocation", () => {
  const at = (words: string[]) => checkInvocation(tree, { file: "a.md", line: 7, words });

  it("accepts known commands, subcommands and positional arguments", () => {
    expect(at(["status"])).toBeUndefined();
    expect(at(["repo", "add", "/path"])).toBeUndefined();
    expect(at(["daemon", "extra"])).toBeUndefined();
    expect(at(["repo", "--help"])).toBeUndefined();
    expect(at(["<id>"])).toBeUndefined();
  });

  it("reports unknown commands and subcommands", () => {
    expect(at(["quests"])?.message).toContain('unknown command "quests"');
    expect(at(["repo", "rm"])).toEqual({
      file: "a.md",
      line: 7,
      command: "arise repo rm",
      message: 'unknown subcommand "rm"; expected one of: add, list',
    });
  });
});

describe("checkDocument", () => {
  it("collects problems with their line", () => {
    const problems = checkDocument(tree, "a.md", "`arise status`\n```\narise pack remove x\n```");
    expect(problems.map((p) => `${p.line}:${p.command}`)).toEqual(["3:arise pack remove"]);
  });
});
