import { describe, expect, it } from "bun:test";
import { listText, permissionText } from "./packs-text";

describe("packs text", () => {
  it("lists items or says none", () => {
    expect(listText([])).toBe("none");
    expect(listText(["a", "b"])).toBe("a, b");
  });

  it("summarises declared permissions", () => {
    expect(permissionText({ permissions: { network: ["slack.com"], workspace: "none", repo: false, secrets: [] } })).toBe(
      "network slack.com; workspace none; repo no; secrets none",
    );
  });
});
