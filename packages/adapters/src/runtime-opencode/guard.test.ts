import { expect, test } from "bun:test";
import { createEventStream } from "@arise/sdk/ports";
import type { Host } from "../opencode-client.js";
import { watchPermissions } from "./guard.js";

test("rejects permission asks, logs them and warns once per unclassified tool", async () => {
  const events = createEventStream<{ type: string; data: Record<string, string> }>();
  const replies: unknown[] = [];
  const warnings: string[] = [];
  const host = {
    event: { subscribe: () => events },
    permission: { reply: async (input: unknown) => void replies.push(input) },
    knownServers: () => ["arise-docs-1"],
  } as unknown as Host;
  const stop = watchPermissions(host, (message) => warnings.push(message));
  events.emit({ type: "permission.asked", data: { id: "req-1", sessionID: "ses-1", action: "shell" } });
  events.emit({ type: "session.tool.input.started", data: { name: "mystery" } });
  events.emit({ type: "session.tool.input.started", data: { name: "mystery" } });
  events.emit({ type: "session.tool.input.started", data: { name: "arise-docs-1_lookup" } });
  await Bun.sleep(20);
  stop();
  events.close();
  expect(replies).toEqual([{ sessionID: "ses-1", requestID: "req-1", decision: "reject" }]);
  expect(warnings.filter((message) => message.includes("rejecting unexpected"))).toHaveLength(1);
  expect(warnings.filter((message) => message.includes("mystery"))).toHaveLength(1);
});
