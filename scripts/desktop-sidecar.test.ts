import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TARGETS } from "./binary-targets.ts";
import { SIDECAR_DIR, TRIPLES, prepareSidecar, sidecarName, sidecarTargets } from "./desktop-sidecar.ts";

const dirs: string[] = [];
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "arise-sidecar-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("sidecar naming", () => {
  it("maps every bun target to its rust triple", () => {
    expect(TRIPLES["bun-darwin-arm64"]).toBe("aarch64-apple-darwin");
    expect(TRIPLES["bun-darwin-x64"]).toBe("x86_64-apple-darwin");
    expect(TRIPLES["bun-linux-x64"]).toBe("x86_64-unknown-linux-gnu");
    expect(TRIPLES["bun-linux-arm64"]).toBe("aarch64-unknown-linux-gnu");
    expect(Object.keys(TRIPLES).sort()).toEqual([...TARGETS].sort());
  });

  it("names the file arise-<triple>", () => {
    expect(sidecarName("bun-linux-x64")).toBe("arise-x86_64-unknown-linux-gnu");
  });
});

describe("prepareSidecar", () => {
  it("copies the built binary under the triple name and makes it executable", () => {
    const root = temp();
    mkdirSync(join(root, "dist"), { recursive: true });
    writeFileSync(join(root, "dist/arise-darwin-arm64"), "binary", { mode: 0o644 });
    const dest = prepareSidecar(root, "bun-darwin-arm64");
    expect(dest).toBe(join(root, SIDECAR_DIR, "arise-aarch64-apple-darwin"));
    expect(readFileSync(dest, "utf8")).toBe("binary");
    expect(statSync(dest).mode & 0o111).toBe(0o111);
  });

  it("fails with the command to run when the binary is missing", () => {
    expect(() => prepareSidecar(temp(), "bun-linux-x64")).toThrow("bun run build:binary --target=linux-x64");
  });
});

describe("sidecarTargets", () => {
  it("defaults to the host and honours explicit targets", () => {
    expect(sidecarTargets([], "bun-darwin-arm64")).toEqual(["bun-darwin-arm64"]);
    expect(sidecarTargets(["--host"], "bun-linux-x64")).toEqual(["bun-linux-x64"]);
    expect(sidecarTargets(["--target=linux-arm64", "--target=darwin-x64"], "bun-linux-x64")).toEqual(["bun-linux-arm64", "bun-darwin-x64"]);
  });
});
