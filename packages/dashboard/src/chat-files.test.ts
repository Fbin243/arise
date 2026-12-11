import { expect, test } from "bun:test";
import {
  addFiles,
  base64Of,
  CHAT_FILE_LIMITS,
  carriesFiles,
  chatFileUrl,
  encodeFiles,
  formatSize,
  type PendingFile,
  previewable,
  transferFiles,
} from "./chat-files";

const pending = (file: File): PendingFile => ({ id: file.name, file, preview: null });
const sized = (name: string, size: number) => new File([new Uint8Array(size)], name);

test("sizes read in bytes, kilobytes and megabytes", () => {
  expect(formatSize(5)).toBe("5 B");
  expect(formatSize(1500)).toBe("2 KB");
  expect(formatSize(10 * 1024 * 1024)).toBe("10 MB");
  expect(formatSize(1.5 * 1024 * 1024)).toBe("1.5 MB");
});

test("only raster images get a preview", () => {
  expect(previewable("image/png")).toBe(true);
  expect(previewable("image/svg+xml")).toBe(false);
  expect(previewable("application/pdf")).toBe(false);
});

test("adding files keeps those within the limits and reports the first rejection", () => {
  const first = addFiles([], [sized("a.txt", 3), sized("big.bin", CHAT_FILE_LIMITS.bytes + 1)], pending);
  expect(first.files.map((item) => item.file.name)).toEqual(["a.txt"]);
  expect(first.error).toBe("big.bin is larger than 10 MB.");
  const many = Array.from({ length: CHAT_FILE_LIMITS.count + 1 }, (_, index) => sized(`f${index}`, 1));
  const counted = addFiles([], many, pending);
  expect(counted.files).toHaveLength(CHAT_FILE_LIMITS.count);
  expect(counted.error).toBe(`Attach at most ${CHAT_FILE_LIMITS.count} files per message.`);
  const half = sized("half", CHAT_FILE_LIMITS.bytes);
  const total = addFiles([pending(half), pending(sized("half2", CHAT_FILE_LIMITS.bytes))], [sized("more", 1)], pending);
  expect(total.error).toBe("Attached files may total at most 20 MB.");
  expect(addFiles([], [sized("ok", 1)], pending).error).toBeNull();
});

test("files encode to base64 with a name and type fallback", async () => {
  expect(base64Of(new Uint8Array([1, 2, 3]))).toBe("AQID");
  expect(base64Of(new Uint8Array(0x8000 + 3)).length).toBe(Math.ceil((0x8000 + 3) / 3) * 4);
  const encoded = await encodeFiles([new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" }), new File(["x"], "")]);
  expect(encoded).toEqual([
    { name: "a.png", mime: "image/png", data: "AQID" },
    { name: "file", mime: "application/octet-stream", data: "eA==" },
  ]);
});

test("transfers expose their files and whether they carry any", () => {
  const file = sized("a", 1);
  expect(transferFiles(null)).toEqual([]);
  expect(transferFiles({ files: [file] })).toEqual([file]);
  expect(carriesFiles(null)).toBe(false);
  expect(carriesFiles({ types: ["text/plain"] })).toBe(false);
  expect(carriesFiles({ types: ["Files"] })).toBe(true);
  expect(chatFileUrl("c 1", "f/1")).toBe("/api/chats/c%201/files/f%2F1");
});
