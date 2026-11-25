import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { loadPatterns, matchLine, parsePatterns, scan, scanContent, scanPath } from "./denylist-scan.ts";

describe("denylist", () => {
  it("parses patterns, ignoring blanks and hash lines, lowercased", () => {
    expect(parsePatterns("# names\nAcme\n\n  internal.host  \n#x\n")).toEqual(["acme", "internal.host"]);
    expect(parsePatterns("Acme, Foo\nbar", /[\n,]/)).toEqual(["acme", "foo", "bar"]);
  });

  it("matches case-insensitive substrings and returns pattern indexes", () => {
    expect(matchLine("Deploy to ACME-prod", ["foo", "acme"])).toEqual([1]);
    expect(matchLine("nothing here", ["foo", "acme"])).toEqual([]);
  });

  it("reports file and line without the pattern value", () => {
    const findings = scanContent({ path: "a.md", content: "ok\nsee acme.example\nok\nAcme again" }, ["acme"]);
    expect(findings).toEqual([
      { file: "a.md", line: 2, reason: "denylist pattern #1" },
      { file: "a.md", line: 4, reason: "denylist pattern #1" },
    ]);
    expect(JSON.stringify(findings)).not.toContain("acme");
  });

  it("skips binary content", () => {
    expect(scanContent({ path: "x.png", content: "acme\0" }, ["acme"])).toEqual([]);
  });

  it("rejects forbidden tracked paths", () => {
    expect(scanPath("shadows/me/notes.md", [])).toHaveLength(1);
    expect(scanPath("local/x.ts", [])).toHaveLength(1);
    expect(scanPath("conf/dev.local.yaml", [])).toHaveLength(1);
    expect(scanPath(".arise/agents/x.yaml", [])).toHaveLength(1);
    expect(scanPath(".arise/config.yaml", [])).toEqual([]);
    expect(scanPath("packages/core/src/locale.ts", [])).toEqual([]);
    expect(scanPath("docs/acme.md", ["acme"])).toEqual([{ file: "docs/acme.md", line: 0, reason: "path matches denylist pattern #1" }]);
  });

  it("checks only paths when there are no patterns", () => {
    expect(scan(["a.ts"], [{ path: "a.ts", content: "acme" }], [])).toEqual([]);
    expect(scan(["a.ts"], [{ path: "a.ts", content: "acme" }], ["acme"])).toHaveLength(1);
  });

  it("loads patterns from the home file and the env", () => {
    const home = mkdtempSync(join(tmpdir(), "denylist-"));
    expect(loadPatterns({ ARISE_HOME: home }).found).toBe(false);
    writeFileSync(join(home, "denylist.txt"), "# c\nAcme\n");
    const loaded = loadPatterns({ ARISE_HOME: home, ARISE_DENYLIST: "foo,acme\nbar" });
    expect(loaded.found).toBe(true);
    expect(loaded.patterns).toEqual(["acme", "foo", "bar"]);
  });
});
