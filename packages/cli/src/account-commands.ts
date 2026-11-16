import { defineCommand } from "citty";
import { createInterface } from "node:readline/promises";
import type { AriseClient } from "./client.js";

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function waitOauth(client: AriseClient, provider: string, attempt: string): Promise<string> {
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const s = await client.oauthStatus(provider, attempt);
    if (s.status !== "pending") return s.status === "failed" ? `failed: ${s.message ?? ""}` : s.status;
  }
  return "expired";
}

async function loginOauth(client: AriseClient, provider: string, methodId: string): Promise<void> {
  const attempt = await client.startOauth(provider, methodId);
  console.log(`Open: ${attempt.url}\n${attempt.instructions}`);
  if (attempt.needsCode) {
    await client.completeOauth(provider, attempt.attemptId, await ask("Code: "));
    console.log("connected");
    return;
  }
  console.log(await waitOauth(client, provider, attempt.attemptId));
}

export function modelCommand(client: AriseClient) {
  return defineCommand({
    meta: { name: "model", description: "Show or change the model of each agent" },
    args: {
      agent: { type: "positional", required: false, description: "agent name, all, or reset" },
      model: { type: "positional", required: false, description: "provider/model" },
      available: { type: "boolean", description: "list models you can use" },
    },
    async run({ args }) {
      const agent = args.agent as string | undefined;
      const model = args.model as string | undefined;
      if (agent === "reset") {
        console.log((await client.resetModels()).message);
        return;
      }
      if (agent !== undefined && model !== undefined) {
        console.log((await client.setModel(agent, model)).message);
        return;
      }
      const view = await client.models();
      if (args.available) view.available.forEach((m) => console.log(`${m.ref}  ${m.name}`));
      else view.settings.forEach((s) => console.log(`${s.overridden ? "*" : " "} ${s.agent.padEnd(10)} ${s.role.padEnd(12)} ${s.model}`));
    },
  });
}

export function loginCommand(client: AriseClient) {
  return defineCommand({
    meta: { name: "login", description: "List providers or log in to one" },
    args: {
      provider: { type: "positional", required: false, description: "provider id" },
      key: { type: "string", description: "API key (otherwise OAuth is used)" },
    },
    async run({ args }) {
      const providerArg = args.provider as string | undefined;
      const key = args.key as string | undefined;
      const providers = await client.providers();
      if (providerArg === undefined) {
        providers.forEach((p) => console.log(`${p.connected ? "connected " : "          "}${p.id}  ${p.name}`));
        return;
      }
      const provider = providers.find((p) => p.id === providerArg);
      if (provider === undefined) throw new Error(`unknown provider ${providerArg}`);
      if (key !== undefined) {
        await client.connectKey(provider.id, key);
        console.log("connected");
        return;
      }
      const oauth = provider.methods.find((m) => m.kind === "oauth");
      if (oauth === undefined) throw new Error("no OAuth method; pass --key");
      await loginOauth(client, provider.id, oauth.id);
    },
  });
}
