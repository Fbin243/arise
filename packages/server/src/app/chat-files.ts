import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChatFile } from "@arise/core";
import type { AgentFile } from "@arise/sdk/ports";

export interface ChatUpload {
  name: string;
  mime?: string | undefined;
  data: string;
}

export const CHAT_FILE_LIMITS = { count: 8, bytes: 10 * 1024 * 1024, total: 20 * 1024 * 1024 };

const FALLBACK_MIME = "application/octet-stream";
const INLINE_IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const NAME_CHARS = 120;
const FILE_ID = /^[0-9a-f-]{36}$/;

export class ChatFileError extends Error {
  constructor(
    message: string,
    readonly tooLarge = false,
  ) {
    super(message);
    this.name = "ChatFileError";
  }
}

export function displayName(name: string): string {
  const base = (name.split(/[\\/]/).at(-1) ?? "").normalize("NFC");
  const cleaned = base
    .replace(/\p{Cc}+/gu, "")
    .trim()
    .slice(-255);
  return cleaned === "" ? "file" : cleaned;
}

export function safeFileName(name: string): string {
  const cleaned = displayName(name)
    .replace(/[^\p{L}\p{N}._\- ]+/gu, "_")
    .replace(/^[.\s]+/, "")
    .trim()
    .slice(-NAME_CHARS);
  return cleaned === "" ? "file" : cleaned;
}

export function mimeOf(mime: string | undefined): string {
  const value = mime?.trim().toLowerCase().split(";")[0] ?? "";
  return MIME.test(value) ? value : FALLBACK_MIME;
}

export function isInlineImage(mime: string): boolean {
  return INLINE_IMAGES.has(mime);
}

export function isFileId(id: string): boolean {
  return FILE_ID.test(id);
}

function kilobytes(size: number): string {
  return size < 1024 ? `${size} B` : `${Math.ceil(size / 1024)} KB`;
}

function decode(upload: ChatUpload): Buffer {
  const data = upload.data.replace(/\s+/g, "");
  if (!BASE64.test(data) || data.length % 4 === 1) throw new ChatFileError(`file ${upload.name} is not valid base64`);
  return Buffer.from(data, "base64");
}

function decodeAll(uploads: ChatUpload[]): Buffer[] {
  if (uploads.length > CHAT_FILE_LIMITS.count) throw new ChatFileError(`attach at most ${CHAT_FILE_LIMITS.count} files per message`);
  const decoded = uploads.map(decode);
  decoded.forEach((bytes, index) => {
    if (bytes.length > CHAT_FILE_LIMITS.bytes) {
      throw new ChatFileError(`file ${uploads[index]?.name ?? ""} exceeds ${kilobytes(CHAT_FILE_LIMITS.bytes)}`, true);
    }
  });
  const total = decoded.reduce((sum, bytes) => sum + bytes.length, 0);
  if (total > CHAT_FILE_LIMITS.total) throw new ChatFileError(`attached files exceed ${kilobytes(CHAT_FILE_LIMITS.total)} in total`, true);
  return decoded;
}

export class ChatFiles {
  constructor(private readonly home: () => string | null) {}

  save(chatId: string, uploads: ChatUpload[]): ChatFile[] {
    if (uploads.length === 0) return [];
    const decoded = decodeAll(uploads);
    const dir = this.dir(chatId);
    mkdirSync(dir, { recursive: true });
    return uploads.map((upload, index) => {
      const file = {
        id: crypto.randomUUID(),
        name: displayName(upload.name),
        mime: mimeOf(upload.mime),
        size: decoded[index]?.length ?? 0,
      };
      writeFileSync(this.pathOf(chatId, file), decoded[index] ?? Buffer.alloc(0), { mode: 0o600 });
      return file;
    });
  }

  pathOf(chatId: string, file: Pick<ChatFile, "id" | "name">): string {
    return join(this.dir(chatId), `${file.id}-${safeFileName(file.name)}`);
  }

  agentFiles(chatId: string, files: ChatFile[]): AgentFile[] {
    return files.map((file) => ({ name: file.name, mime: file.mime, path: this.pathOf(chatId, file) }));
  }

  prompt(chatId: string, text: string, files: ChatFile[]): string {
    if (files.length === 0) return text;
    const lines = files.map((file) => `- ${file.name} (${file.mime}, ${kilobytes(file.size)}): ${this.pathOf(chatId, file)}`);
    const list = ["The user attached these files; read them from disk with your tools:", ...lines].join("\n");
    return text === "" ? list : `${text}\n\n${list}`;
  }

  remove(chatId: string): void {
    const home = this.home();
    if (home !== null) rmSync(join(home, "chat-files", chatId), { recursive: true, force: true });
  }

  private dir(chatId: string): string {
    const home = this.home();
    if (home === null) throw new ChatFileError("chat files need an arise home");
    return join(home, "chat-files", chatId);
  }
}
