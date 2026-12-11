import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAT_FILE_LIMITS, ChatFileError, ChatFiles, displayName, isFileId, isInlineImage, mimeOf, safeFileName } from "./chat-files.js";

function home(run: (files: ChatFiles, dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "arise-chat-files-"));
  try {
    run(new ChatFiles(() => dir), dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const base64 = (text: string) => Buffer.from(text).toString("base64");

test("file names lose directories and unsafe characters", () => {
  expect(safeFileName("../../etc/passwd")).toBe("passwd");
  expect(safeFileName("C:\\Users\\me\\a b.png")).toBe("a b.png");
  expect(safeFileName(".hidden")).toBe("hidden");
  expect(safeFileName("ảnh*?.jpg")).toBe("ảnh_.jpg");
  expect(displayName("dir/ảnh màn hình.png")).toBe("ảnh màn hình.png");
  expect(displayName("a\u0000b")).toBe("ab");
  expect(displayName(" ")).toBe("file");
  expect(safeFileName("///")).toBe("file");
  expect(safeFileName(`${"x".repeat(200)}.txt`)).toHaveLength(120);
});

test("mime types are normalised and unknown ones fall back to binary", () => {
  expect(mimeOf("Image/PNG")).toBe("image/png");
  expect(mimeOf("text/plain; charset=utf-8")).toBe("text/plain");
  expect(mimeOf("")).toBe("application/octet-stream");
  expect(mimeOf(undefined)).toBe("application/octet-stream");
  expect(mimeOf("not a mime")).toBe("application/octet-stream");
  expect(isInlineImage("image/png")).toBe(true);
  expect(isInlineImage("image/svg+xml")).toBe(false);
  expect(isFileId(crypto.randomUUID())).toBe(true);
  expect(isFileId("../x")).toBe(false);
});

test("saved files are written under the chat's directory and listed in the prompt", () => {
  home((files, dir) => {
    const [file] = files.save("c1", [{ name: "notes.txt", mime: "text/plain", data: base64("hello") }]);
    if (file === undefined) throw new Error("no file");
    expect(file).toMatchObject({ name: "notes.txt", mime: "text/plain", size: 5 });
    const path = files.pathOf("c1", file);
    expect(path.startsWith(join(dir, "chat-files", "c1"))).toBe(true);
    expect(readFileSync(path, "utf8")).toBe("hello");
    expect(files.agentFiles("c1", [file])).toEqual([{ name: "notes.txt", mime: "text/plain", path }]);
    expect(files.prompt("c1", "read this", [file])).toBe(
      `read this\n\nThe user attached these files; read them from disk with your tools:\n- notes.txt (text/plain, 5 B): ${path}`,
    );
    expect(files.prompt("c1", "", [file]).startsWith("The user attached")).toBe(true);
    expect(files.prompt("c1", "plain", [])).toBe("plain");
    expect(files.save("c1", [])).toEqual([]);
    files.remove("c1");
    expect(existsSync(path)).toBe(false);
  });
});

test("invalid data, too many files and oversized files are rejected", () => {
  home((files) => {
    expect(() => files.save("c1", [{ name: "a", data: "!!!" }])).toThrow("not valid base64");
    const many = Array.from({ length: CHAT_FILE_LIMITS.count + 1 }, () => ({ name: "a", data: "" }));
    expect(() => files.save("c1", many)).toThrow(`at most ${CHAT_FILE_LIMITS.count}`);
    const big = Buffer.alloc(CHAT_FILE_LIMITS.bytes + 1).toString("base64");
    let error: unknown;
    try {
      files.save("c1", [{ name: "big.bin", data: big }]);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ChatFileError);
    expect(error instanceof ChatFileError && error.tooLarge).toBe(true);
    const half = Buffer.alloc(CHAT_FILE_LIMITS.bytes).toString("base64");
    expect(() =>
      files.save("c1", [
        { name: "a", data: half },
        { name: "b", data: half },
        { name: "c", data: half },
      ]),
    ).toThrow("in total");
  });
});

test("files need an arise home", () => {
  const files = new ChatFiles(() => null);
  expect(() => files.save("c1", [{ name: "a", data: base64("x") }])).toThrow("need an arise home");
  expect(() => files.remove("c1")).not.toThrow();
});
