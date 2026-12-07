import { closeSync, fstatSync, ftruncateSync, openSync, writeSync } from "node:fs";

export const LOG_LIMIT = 32 * 1024 * 1024;

export class CappedLog {
  private readonly fd: number;
  private size: number;
  readonly initiallyExceeded: boolean;

  constructor(path: string) {
    this.fd = openSync(path, "a", 0o600);
    try {
      this.size = fstatSync(this.fd).size;
      this.initiallyExceeded = this.size > LOG_LIMIT;
      if (this.initiallyExceeded) {
        ftruncateSync(this.fd, LOG_LIMIT);
        this.size = LOG_LIMIT;
      }
    } catch (error) {
      closeSync(this.fd);
      throw error;
    }
  }

  append(chunk: Uint8Array): boolean {
    const allowed = Math.min(chunk.length, LOG_LIMIT - this.size);
    let offset = 0;
    while (offset < allowed) {
      const written = writeSync(this.fd, chunk, offset, allowed - offset);
      if (written === 0) throw new Error("log write made no progress");
      offset += written;
      this.size += written;
    }
    return allowed === chunk.length;
  }

  close(): void {
    closeSync(this.fd);
  }
}
