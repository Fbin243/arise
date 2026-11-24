import type { BusEvent } from "@arise/sdk/plugin";

export function eventContext(event: Pick<BusEvent, "payload" | "name" | "source" | "key">): Record<string, unknown> {
  return { event: event.payload, eventName: event.name, eventSource: event.source, eventKey: event.key };
}
