import type { Host } from "./opencode-client.js";
import type { ClaudeWorkers } from "./claude-workers.js";
import { providerFailure } from "./claude-diagnostics.js";

type Result = Awaited<ReturnType<Host["model"]["list"]>> & { errors: { provider: string; message: string }[] };

export function claudeModels(
  base: Host,
  workers: ClaudeWorkers,
  warn: (message: string) => void,
  root: string,
): (...args: Parameters<Host["model"]["list"]>) => Promise<Result> {
  return async (...args) => {
    const [shared, isolated] = await Promise.allSettled([base.model.list(...args), isolatedModels(base, workers, args)]);
    const errors: Result["errors"] = [];
    let data = shared.status === "fulfilled" ? shared.value.data : [];
    if (shared.status === "rejected") errors.push({ provider: "shared", message: providerFailure("/api/model", shared.reason) });
    if (isolated.status === "rejected") {
      data = data.filter((model) => model.providerID !== "claude-agent");
      errors.push({
        provider: "claude-agent",
        message: providerFailure("/api/integration/claude-agent/connect/external or /api/model", isolated.reason),
      });
    } else if (isolated.value !== undefined) {
      data = [
        ...data.filter((model) => model.providerID !== "claude-agent"),
        ...isolated.value.data.filter((model) => model.providerID === "claude-agent"),
      ];
    }
    for (const error of errors) warn(`${error.provider}: ${error.message}`);
    return { location: modelLocation(shared, isolated, args[0]?.location?.directory ?? root), data, errors };
  };
}

function modelLocation(
  shared: PromiseSettledResult<Awaited<ReturnType<Host["model"]["list"]>>>,
  isolated: PromiseSettledResult<Awaited<ReturnType<Host["model"]["list"]>> | undefined>,
  directory: string,
): Result["location"] {
  const location = shared.status === "fulfilled" ? shared.value.location : undefined;
  const isolatedLocation = isolated.status === "fulfilled" ? isolated.value?.location : undefined;
  return location ?? isolatedLocation ?? { directory };
}

async function isolatedModels(base: Host, workers: ClaudeWorkers, args: Parameters<Host["model"]["list"]>) {
  const credentials = await base.credential.list();
  const active = credentials.find((item) => item.integrationID === "claude-agent" && item.active);
  if (active === undefined || workers.accounts.directory(active.id) === undefined) return;
  return (await workers.worker(active.id)).model.list(...args);
}
