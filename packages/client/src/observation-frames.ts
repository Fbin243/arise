import { redactDiagnostics, type ErrorDetailValue } from "./error-details.js";

export interface ObservationEvent {
  type: "event";
  event: string;
  data: ErrorDetailValue;
}

function parseFrame(text: string): ObservationEvent | undefined {
  let event = "message";
  const parts: string[] = [];
  for (const line of text.replaceAll("\r\n", "\n").split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trimStart();
    if (line.startsWith("data:")) parts.push(line.slice(5).replace(/^ /u, ""));
  }
  if (parts.length === 0) return undefined;
  const textData = parts.join("\n");
  let data: unknown = textData;
  try {
    data = JSON.parse(textData);
  } catch {
    data = textData;
  }
  const safe = redactDiagnostics({ event, data });
  if (typeof safe !== "object" || safe === null || Array.isArray(safe)) return undefined;
  return { type: "event", event: String(safe["event"]), data: safe["data"] ?? null };
}

export class ObservationFrames {
  count = 0;
  private readonly bytes = new Uint8Array(65_536);
  private size = 0;
  private total = 0;

  constructor(
    private readonly maxEvents: number,
    private readonly emit: (frame: ObservationEvent) => void,
  ) {}

  push(chunk: Uint8Array): boolean {
    for (const byte of chunk) {
      if (this.size === this.bytes.length || this.total === 1_048_576) return true;
      this.bytes[this.size] = byte;
      this.size += 1;
      this.total += 1;
      if (!this.complete()) continue;
      const frame = parseFrame(new TextDecoder().decode(this.bytes.subarray(0, this.size)));
      this.size = 0;
      if (frame === undefined) continue;
      this.count += 1;
      this.emit(frame);
      if (this.count === this.maxEvents) return true;
    }
    return false;
  }

  private complete(): boolean {
    const end = this.size;
    if (this.bytes[end - 1] !== 10) return false;
    if (this.bytes[end - 2] === 10) return true;
    return this.bytes[end - 2] === 13 && this.bytes[end - 3] === 10 && this.bytes[end - 4] === 13;
  }
}
