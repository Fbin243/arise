import { unwrap } from "@arise/client";
import { setTimeout as delay } from "node:timers/promises";
import type { AriseApi } from "./api.js";
import { CliError } from "./output.js";

interface Attempt {
  kind: "command" | "oauth";
  attemptId: string;
}
interface Method {
  kind: "command" | "external";
  id: string;
}

async function poll(client: AriseApi, param: { id: string; kind: Attempt["kind"]; attempt: string }, signal: AbortSignal) {
  const deadline = Date.now() + 660_000;
  const route = client.hc.api.providers[":id"].connection[":kind"][":attempt"];
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const status = await unwrap(route.$get({ param }, { init: { signal } }));
    if (status.status !== "pending") return status;
    await delay(1000, undefined, { signal });
  }
  throw new CliError("LOGIN_TIMEOUT", "Claude sign-in timed out.");
}

export async function loginClaude(client: AriseApi, provider: string, method: Method): Promise<void> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  let attempt: Attempt | null = null;
  let finished = false;
  try {
    const result = await unwrap(
      client.hc.api.providers[":id"].connect.$post({
        param: { id: provider },
        json: { kind: method.kind, methodId: method.id },
      }),
    );
    attempt = result.attempt;
    if (attempt !== null) {
      console.log(`Sign-in started: ${attempt.attemptId}. Complete authentication in your browser; waiting for the profile to be saved.`);
      const status = await poll(client, { id: provider, kind: attempt.kind, attempt: attempt.attemptId }, controller.signal);
      finished = true;
      if (status.status !== "complete") throw new CliError("LOGIN_FAILED", status.message ?? `Claude sign-in ${status.status}.`);
    }
    console.log("connected");
  } catch (error) {
    if (controller.signal.aborted) throw new CliError("LOGIN_CANCELLED", "Claude sign-in interrupted.");
    throw error;
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
    if (attempt !== null && !finished) {
      const param = { id: provider, kind: attempt.kind, attempt: attempt.attemptId };
      await unwrap(client.hc.api.providers[":id"].connection[":kind"][":attempt"].$delete({ param }));
    }
  }
}
