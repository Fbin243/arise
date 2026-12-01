import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, type BigIntStats } from "node:fs";
import type { JournalEvent, Projection } from "./journal.js";

type Stamp = BigIntStats;
type Parser = (line: string, seq: number, prev: string) => JournalEvent;

function emptyProjection(): Projection {
  return { state: "empty", outcome: null, seq: 0, error: null, warnings: [], has: () => false, last: () => undefined };
}

export class JournalIndex {
  readonly events: JournalEvent[] = [];
  readonly work = { bytes: 0, parsed: 0, projected: 0 };
  private stamp: Stamp | undefined;
  private offset = 0;
  private prefix = createHash("sha256");
  private projectionValue: Projection = emptyProjection();
  private latest = new Map<JournalEvent["type"], Record<string, unknown>>();

  fresh(stat: Stamp): boolean {
    const old = this.stamp;
    return (
      old !== undefined &&
      old.dev === stat.dev &&
      old.ino === stat.ino &&
      old.size === stat.size &&
      old.mtimeNs === stat.mtimeNs &&
      old.ctimeNs === stat.ctimeNs
    );
  }

  load(file: string, parse: Parser): void {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const before = fstatSync(fd, { bigint: true });
      if (!before.isFile() || before.size > 8n * 1024n * 1024n) throw new Error("journal exceeds the supported size");
      const buffer = Buffer.alloc(Number(before.size));
      let position = 0;
      while (position < buffer.length) {
        const read = readSync(fd, buffer, position, buffer.length - position, position);
        if (read === 0) throw new Error("journal changed during read");
        position += read;
      }
      const after = fstatSync(fd, { bigint: true });
      if (before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs || before.size !== after.size)
        throw new Error("journal changed during read");
      const current = lstatSync(file, { bigint: true });
      if (current.dev !== after.dev || current.ino !== after.ino || current.ctimeNs !== after.ctimeNs)
        throw new Error("journal replaced during read");
      this.work.bytes += buffer.length;
      const complete = buffer.subarray(0, buffer.lastIndexOf(10) + 1);
      const start = this.reconcile(before, complete);
      for (const line of complete.subarray(start).toString("utf8").split("\n")) {
        if (line !== "") {
          this.include(parse(line, this.events.length + 1, this.lastDigest()));
          this.work.parsed++;
        }
      }
      this.offset = complete.length;
      this.prefix = createHash("sha256").update(complete);
      this.stamp = after;
    } finally {
      closeSync(fd);
    }
  }

  private reconcile(stat: Stamp, complete: Buffer): number {
    const old = this.stamp;
    if (old !== undefined && old.dev === stat.dev && old.ino === stat.ino && stat.size > old.size && complete.length >= this.offset) {
      const digest = createHash("sha256").update(complete.subarray(0, this.offset)).digest("hex");
      if (digest !== this.prefix.copy().digest("hex")) throw new Error("journal prefix digest mismatch");
      return this.offset;
    }
    this.reset();
    return 0;
  }

  private reset(): void {
    this.stamp = undefined;
    this.events.length = 0;
    this.latest.clear();
    this.projectionValue = emptyProjection();
  }

  lastDigest(): string {
    return this.events.at(-1)?.digest ?? "0".repeat(64);
  }

  completeBytes(): number {
    return this.offset;
  }

  written(event: JournalEvent, file: string, encoded: string): void {
    const stat = lstatSync(file, { bigint: true });
    const old = this.stamp;
    if (
      stat.size !== BigInt(this.offset + Buffer.byteLength(encoded)) ||
      (old !== undefined && (old.dev !== stat.dev || old.ino !== stat.ino))
    ) {
      this.stamp = undefined;
      return;
    }
    this.include(event);
    this.offset += Buffer.byteLength(encoded);
    this.prefix.update(encoded);
    this.stamp = stat;
  }

  include(event: JournalEvent): void {
    if (this.events.length >= 20_000) throw new Error("journal limit exceeded");
    const immutable = Object.freeze(structuredClone(event));
    this.events.push(immutable);
    this.latest.set(event.type, immutable.data);
    const p = this.projectionValue;
    if (event.type !== "progress" && event.type !== "note") p.state = event.type;
    p.outcome = ["committed", "aborted", "rolled-back", "recovery-required"].includes(p.state) ? (p.state as Projection["outcome"]) : null;
    if (event.type !== "progress" && typeof event.data["code"] === "string") {
      const code = event.data["code"];
      const message = event.data["message"];
      p.error = { code, message: typeof message === "string" ? message : code };
    }
    if (event.type === "note" && typeof event.data["warning"] === "string") {
      p.warnings.push(event.data["warning"]);
      if (p.warnings.length > 500) p.warnings.shift();
    }
    p.seq = this.events.length;
    this.work.projected++;
  }

  projection(): Projection {
    const p = this.projectionValue;
    const latest = new Map(this.latest);
    return {
      ...p,
      error: p.state === "committed" ? null : structuredClone(p.error),
      warnings: [...p.warnings],
      has: (type) => latest.has(type),
      last: (type) => structuredClone(latest.get(type)),
    };
  }
}
import { createHash } from "node:crypto";
