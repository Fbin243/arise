import type { Host } from "../opencode-client.js";
import { toolObserver } from "./policy.js";

type Subscription = ReturnType<Host["event"]["subscribe"]>;
type Event = Subscription extends AsyncIterable<infer E> ? E : never;

async function handle(host: Host, event: Event, observe: (name: string) => void, warn: (message: string) => void): Promise<void> {
  if (event.type === "session.tool.input.started") {
    observe(event.data.name);
    return;
  }
  if (event.type !== "permission.asked") return;
  observe(event.data.action);
  warn(`rejecting unexpected OpenCode permission ask: ${event.data.action} (session ${event.data.sessionID})`);
  await host.permission.reply({ sessionID: event.data.sessionID, requestID: event.data.id, decision: "reject" });
}

export function watchPermissions(host: Host, warn: (message: string) => void): () => void {
  const controller = new AbortController();
  const observe = toolObserver(warn, () => host.knownServers?.() ?? []);
  const subscribe = async (): Promise<void> => {
    for await (const event of host.event.subscribe({
      types: ["permission.asked", "session.tool.input.started"],
      signal: controller.signal,
    })) {
      await handle(host, event, observe, warn);
    }
  };
  const run = async (): Promise<void> => {
    while (!controller.signal.aborted) {
      try {
        await subscribe();
      } catch (error) {
        if (!controller.signal.aborted) warn(`OpenCode permission subscription failed: ${String(error)}`);
      }
      if (!controller.signal.aborted) await Bun.sleep(250);
    }
  };
  void run().catch((error: unknown) => warn(`OpenCode permission guard failed: ${String(error)}`));
  return () => controller.abort();
}
