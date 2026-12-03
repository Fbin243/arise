import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { CliError } from "./output.js";
import { privateStdin } from "./input.js";
import { modelPriceCommand } from "./provider-command.js";
import { unwrap } from "@arise/client";

async function loginProvider(client: AriseApi, provider: Awaited<ReturnType<AriseApi["providers"]>>[number]): Promise<void> {
  const command = provider.methods.find((m) => m.kind === "command" || m.kind === "external");
  if (provider.id === "claude-agent" && command !== undefined) {
    const result = await unwrap(
      client.hc.api.providers[":id"].connect.$post({
        param: { id: provider.id },
        json: { kind: command.kind as "command" | "external", methodId: command.id },
      }),
    );
    console.log(result.attempt === null ? "connected" : `Sign-in started: ${result.attempt.attemptId}. Continue in the dashboard.`);
    return;
  }
  const oauth = provider.methods.find((m) => m.kind === "oauth");
  if (oauth === undefined) throw new Error("no OAuth method; pass --key-stdin");
  await loginOauth(client, provider.id, oauth.id);
}

async function waitOauth(client: AriseApi, provider: string, attempt: string): Promise<string> {
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const s = await client.oauthStatus(provider, attempt);
    if (s.status !== "pending") return s.status === "failed" ? `failed: ${s.message ?? ""}` : s.status;
  }
  return "expired";
}

async function loginOauth(client: AriseApi, provider: string, methodId: string): Promise<void> {
  const attempt = await client.startOauth(provider, methodId);
  console.log(`Open: ${attempt.url}\n${attempt.instructions}`);
  if (attempt.needsCode) {
    console.log(`Private code input required. Continue in the dashboard or use provider oauth complete for attempt ${attempt.attemptId}.`);
    return;
  }
  console.log(await waitOauth(client, provider, attempt.attemptId));
}

export function modelCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "model", description: "List the models you can use" },
    subCommands: { prices: modelPriceCommand(client) },
    async run({ rawArgs }) {
      if (rawArgs[0] === "prices") return;
      const view = await client.models();
      view.available.forEach((m) => console.log(`${m.ref}  ${m.name}`));
      view.errors.forEach((error) => console.error(`Warning: ${error.provider}: ${error.message}`));
    },
  });
}

export function loginCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "login", description: "List providers or log in to one" },
    args: {
      provider: { type: "positional", required: false, description: "provider id" },
      key: { type: "string", description: "API key (otherwise OAuth is used)" },
      "key-stdin": { type: "boolean", description: "Read API key from private redirected stdin" },
    },
    async run({ args }) {
      const providerArg = args.provider as string | undefined;
      const key = args.key as string | undefined;
      if (key !== undefined) throw new CliError("PRIVATE_INPUT_REQUIRED", "Literal --key is unsafe; use --key-stdin");
      if (args["key-stdin"] === true && providerArg === undefined)
        throw new CliError("INVALID_ARGUMENT", "--key-stdin requires a provider");
      const providers = await client.providers();
      if (providerArg === undefined) {
        providers.forEach((p) => console.log(`${p.connected ? "connected " : "          "}${p.id}  ${p.name}`));
        return;
      }
      const provider = providers.find((p) => p.id === providerArg);
      if (provider === undefined) throw new Error(`unknown provider ${providerArg}`);
      if (args["key-stdin"] === true) {
        await client.connectKey(provider.id, await privateStdin());
        console.log("connected");
        return;
      }
      await loginProvider(client, provider);
    },
  });
}
