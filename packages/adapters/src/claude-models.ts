import type { Host } from "./opencode-client.js";
import type { ClaudeWorkers } from "./claude-workers.js";

export function nativeModels(base: Host, workers: ClaudeWorkers, root: string): NonNullable<Host["modelListing"]> {
  return async (input, request) => {
    const [shared, native] = await Promise.allSettled([base.model.list(input, request), isolatedModels(base, workers, { input, request })]);
    const errors: { provider: string; message: string }[] = [];
    if (shared.status === "rejected") errors.push({ provider: "shared", message: "Shared provider models could not be listed." });
    if (native.status === "rejected")
      errors.push({
        provider: "claude-agent",
        message: "Isolated Claude models could not be listed. Check the daemon log for runtime diagnostics.",
      });
    const isolated = native.status === "rejected" || native.value !== undefined;
    const data = shared.status === "fulfilled" ? shared.value.data.filter((model) => !isolated || model.providerID !== "claude-agent") : [];
    if (native.status === "fulfilled" && native.value !== undefined) data.push(...native.value);
    return { location: shared.status === "fulfilled" ? shared.value.location : { directory: root }, data, errors };
  };
}

async function isolatedModels(
  base: Host,
  workers: ClaudeWorkers,
  options: {
    input: Parameters<Host["model"]["list"]>[0];
    request: Parameters<Host["model"]["list"]>[1];
  },
) {
  const credentials = await base.credential.list();
  const active = credentials.find((item) => item.integrationID === "claude-agent" && item.active);
  if (active === undefined || workers.accounts.directory(active.id) === undefined) return;
  const result = await (await workers.worker(active.id)).model.list(options.input, options.request);
  return result.data.filter((item) => item.providerID === "claude-agent");
}
