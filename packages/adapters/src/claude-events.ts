import { createEventStream } from "@arise/sdk/ports";
import type { Host } from "./opencode-client.js";

type Event = ReturnType<Host["event"]["subscribe"]> extends AsyncIterable<infer Item> ? Item : never;
interface Subscriber {
  types?: readonly string[];
  stream: ReturnType<typeof createEventStream<Event>>;
}

export class ClaudeEvents {
  private readonly subscribers = new Set<Subscriber>();
  private readonly controller = new AbortController();
  private readonly readers = new Set<Promise<void>>();

  constructor(private readonly warn: (message: string) => void) {}

  attach(host: Host): void {
    const reading = this.read(host).catch(() => {
      if (!this.controller.signal.aborted) this.warn("Native account event subscription stopped.");
    });
    this.readers.add(reading);
    void reading.then(() => this.readers.delete(reading));
  }

  private async read(host: Host): Promise<void> {
    while (!this.controller.signal.aborted) {
      try {
        for await (const event of host.event.subscribe({ signal: this.controller.signal })) {
          this.publish(event);
        }
      } catch {
        if (!this.controller.signal.aborted) this.warn("Native account event stream disconnected; reconnecting.");
      }
      if (!this.controller.signal.aborted) await Bun.sleep(250);
    }
  }

  private publish(event: Event): void {
    for (const subscriber of this.subscribers) {
      if (event.type === "server.connected" || subscriber.types === undefined || subscriber.types.includes(event.type)) {
        subscriber.stream.emit(event);
      }
    }
  }

  subscribe: Host["event"]["subscribe"] = ((options?: { types?: readonly string[]; signal?: AbortSignal }) => {
    const subscriber: Subscriber = {
      stream: createEventStream<Event>(),
      ...(options?.types === undefined ? {} : { types: options.types }),
    };
    const aborted = () => subscriber.stream.close();
    const subscribers = this.subscribers;
    const closed = this.controller.signal;
    return {
      async *[Symbol.asyncIterator]() {
        if (options?.signal?.aborted || closed.aborted) return;
        subscribers.add(subscriber);
        options?.signal?.addEventListener("abort", aborted, { once: true });
        try {
          yield* subscriber.stream;
        } finally {
          subscribers.delete(subscriber);
          options?.signal?.removeEventListener("abort", aborted);
          subscriber.stream.close();
        }
      },
    };
  }) as Host["event"]["subscribe"];

  async close(): Promise<void> {
    this.controller.abort();
    for (const subscriber of this.subscribers) subscriber.stream.close();
    await Promise.all(this.readers);
  }
}
