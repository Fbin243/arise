import { ApiError, unwrap } from "@arise/client";
import { defineCommand } from "citty";
import type { AriseApi } from "./api.js";
import { objectValue, privateStdin } from "./input.js";
import { CliError, recordResult, requirePrivateConfirmation } from "./output.js";

const providerArg = { type: "positional", required: true, description: "Exact provider id" } as const;
const attemptArgs = {
  provider: providerArg,
  attempt: { type: "positional", required: true, description: "Exact connection attempt id" },
} as const;
const profileArgs = {
  provider: providerArg,
  profile: { type: "positional", required: true, description: "Exact profile id" },
} as const;

function print(value: unknown): void {
  recordResult(value);
  console.log(JSON.stringify(value));
}

async function safeCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof ApiError) throw new ApiError("Account operation failed", error.status);
    throw new CliError("ACCOUNT_OPERATION_FAILED", "Account operation failed");
  }
}

function kindOf(value: string): "key" | "oauth" | "command" | "external" {
  if (value === "key" || value === "oauth" || value === "command" || value === "external") return value;
  throw new CliError("INVALID_ARGUMENT", "Unsupported connection kind");
}

function attemptKind(value: string): "oauth" | "command" {
  if (value === "oauth" || value === "command") return value;
  throw new CliError("INVALID_ARGUMENT", "Connection kind must be oauth or command");
}

function safeStatus(value: { status: string }): unknown {
  return { status: value.status, actionNeeded: value.status === "pending", channel: "dashboard" };
}

function safeAttempt(value: { attemptId: string; kind?: string } | null): unknown {
  if (value === null) return { connected: true };
  return { attemptId: value.attemptId, kind: value.kind, actionNeeded: true, channel: "dashboard" };
}

function readCommand(name: string, read: () => Promise<unknown>) {
  return defineCommand({
    meta: { name, description: name },
    async run() {
      print(await safeCall(read));
    },
  });
}

export function accountSurfaceCommands(client: AriseApi) {
  const api = client.hc.api;
  return {
    provider: defineCommand({
      meta: { name: "provider", description: "Manage provider connections without exposing private login material" },
      subCommands: {
        list: readCommand("list", async () =>
          (await unwrap(api.providers.$get())).map((provider) => ({
            id: provider.id,
            name: provider.name,
            connected: provider.connected,
            methods: provider.methods.map((method) => ({ id: method.id, kind: method.kind, label: method.label })),
          })),
        ),
        connect: connectCommand(client),
        ...connectionCommands(client),
        oauth: oauthCommand(client),
      },
    }),
    profile: profileCommand(client),
  };
}

function connectCommand(client: AriseApi) {
  return defineCommand({
    meta: { name: "connect", description: "Connect using private stdin JSON with key or answer fields" },
    args: {
      provider: providerArg,
      kind: { type: "string", required: true, description: "key, oauth, command or external" },
      method: { type: "string", required: true, description: "Exact method id" },
      label: { type: "string", description: "Profile label" },
      "replace-profile": { type: "string", description: "Exact profile to replace" },
      stdin: { type: "boolean", description: "Read private key/answer JSON from redirected stdin" },
      key: { type: "string", description: "Not accepted; use private stdin" },
      answer: { type: "string", description: "Not accepted; use private stdin" },
    },
    async run({ args }) {
      if (args.key !== undefined || args.answer !== undefined)
        throw new CliError("PRIVATE_INPUT_REQUIRED", "Credentials and answers require private stdin");
      const kind = kindOf(args.kind);
      if (kind === "key" && args.stdin !== true) throw new CliError("PRIVATE_INPUT_REQUIRED", "Key connections require private stdin");
      const target = { provider: args.provider, kind, methodId: args.method, label: args.label, replaceProfile: args["replace-profile"] };
      await requirePrivateConfirmation("provider_connect", target);
      const privateInput = args.stdin === true ? await connectInput() : {};
      if (kind === "key" && !privateInput.key?.trim()) throw new CliError("INVALID_INPUT", "Private stdin must contain a nonempty key");
      const json = { kind, methodId: args.method, label: args.label, replaceProfile: args["replace-profile"], ...privateInput };
      const result = await safeCall(() => unwrap(client.hc.api.providers[":id"].connect.$post({ param: { id: args.provider }, json })));
      print(safeAttempt(result.attempt));
    },
  });
}

async function connectInput(): Promise<{ key?: string; answer?: Record<string, string | number | boolean | string[]> }> {
  try {
    const parsed: unknown = JSON.parse(await privateStdin());
    const value = objectValue(parsed);
    if (Object.keys(value).some((field) => field !== "key" && field !== "answer")) throw new Error("invalid");
    const key = value["key"];
    if (key !== undefined && typeof key !== "string") throw new Error("invalid");
    const answer = value["answer"] === undefined ? undefined : loginAnswer(value["answer"]);
    return { ...(typeof key === "string" ? { key } : {}), ...(answer === undefined ? {} : { answer }) };
  } catch {
    throw new CliError("INVALID_INPUT", "Invalid private connection input");
  }
}

function loginAnswer(value: unknown): Record<string, string | number | boolean | string[]> {
  const answer: Record<string, string | number | boolean | string[]> = {};
  for (const [key, entry] of Object.entries(objectValue(value))) {
    if (typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean") answer[key] = entry;
    else if (Array.isArray(entry) && entry.every((item): item is string => typeof item === "string")) answer[key] = entry;
    else throw new Error("invalid");
  }
  return answer;
}

function connectionCommands(client: AriseApi) {
  const route = client.hc.api.providers[":id"].connection[":kind"][":attempt"];
  const definitions = { ...attemptArgs, kind: { type: "string", required: true, description: "oauth or command" } } as const;
  return {
    connection: defineCommand({
      meta: { name: "connection", description: "Read safe connection status" },
      args: definitions,
      async run({ args }) {
        const param = { id: args.provider, kind: attemptKind(args.kind), attempt: args.attempt };
        print(safeStatus(await safeCall(() => unwrap(route.$get({ param })))));
      },
    }),
    cancel: defineCommand({
      meta: { name: "cancel", description: "Cancel an exact connection attempt" },
      args: definitions,
      async run({ args }) {
        const param = { id: args.provider, kind: attemptKind(args.kind), attempt: args.attempt };
        await requirePrivateConfirmation("provider_cancel", param);
        await safeCall(() => unwrap(route.$delete({ param })));
        print({ ok: true });
      },
    }),
  };
}

function oauthCommand(client: AriseApi) {
  const api = client.hc.api.providers[":id"].oauth;
  return defineCommand({
    meta: { name: "oauth", description: "Start or inspect OAuth; private instructions stay in the dashboard" },
    subCommands: {
      start: defineCommand({
        args: { provider: providerArg, method: { type: "string", required: true, description: "Exact method id" } },
        async run({ args }) {
          const param = { id: args.provider };
          const json = { methodId: args.method };
          await requirePrivateConfirmation("provider_oauth_start", { ...param, ...json });
          print(safeAttempt(await safeCall(() => unwrap(api.$post({ param, json })))));
        },
      }),
      status: defineCommand({
        args: attemptArgs,
        async run({ args }) {
          const param = { id: args.provider, attempt: args.attempt };
          print(safeStatus(await safeCall(() => unwrap(api[":attempt"].$get({ param })))));
        },
      }),
      complete: defineCommand({
        args: {
          ...attemptArgs,
          "code-stdin": { type: "boolean", description: "Read private completion code from redirected stdin" },
          code: { type: "string", description: "Not accepted; use private stdin" },
        },
        async run({ args }) {
          if (args.code !== undefined) throw new CliError("PRIVATE_INPUT_REQUIRED", "Completion codes require private stdin");
          const param = { id: args.provider, attempt: args.attempt };
          await requirePrivateConfirmation("provider_oauth_complete", param);
          const json = args["code-stdin"] === true ? { code: await privateStdin() } : {};
          await safeCall(() => unwrap(api[":attempt"].complete.$post({ param, json })));
          print({ ok: true });
        },
      }),
    },
  });
}

function profileCommand(client: AriseApi) {
  const api = client.hc.api;
  return defineCommand({
    meta: { name: "profile", description: "Manage exact provider profiles" },
    subCommands: {
      list: readCommand("list", async () =>
        (await unwrap(api["provider-profiles"].$get())).map(({ id, provider, label, method, active, needsAuth }) => ({
          id,
          provider,
          label,
          method,
          active,
          needsAuth,
        })),
      ),
      ...profileChanges(client),
      settings: defineCommand({
        subCommands: {
          get: readCommand("get", () => unwrap(api["provider-profiles"].settings.$get())),
          set: defineCommand({
            args: { "auto-switch": { type: "string", required: true, description: "true or false" } },
            async run({ args }) {
              if (args["auto-switch"] !== "true" && args["auto-switch"] !== "false")
                throw new CliError("INVALID_ARGUMENT", "auto-switch must be true or false");
              const json = { autoSwitch: args["auto-switch"] === "true" };
              await requirePrivateConfirmation("profile_settings", json);
              print(await safeCall(() => unwrap(api["provider-profiles"].settings.$put({ json }))));
            },
          }),
        },
      }),
    },
  });
}

function profileChanges(client: AriseApi) {
  const api = client.hc.api.providers[":id"].profiles[":profile"];
  return {
    activate: defineCommand({
      args: profileArgs,
      async run({ args }) {
        const param = { id: args.provider, profile: args.profile };
        await requirePrivateConfirmation("profile_activate", param);
        print(await safeCall(() => unwrap(api.activate.$post({ param }))));
      },
    }),
    rename: defineCommand({
      args: { ...profileArgs, label: { type: "string", required: true, description: "New profile label" } },
      async run({ args }) {
        const param = { id: args.provider, profile: args.profile };
        const json = { label: args.label };
        await requirePrivateConfirmation("profile_rename", { ...param, ...json });
        print(await safeCall(() => unwrap(api.$patch({ param, json }))));
      },
    }),
    delete: defineCommand({
      args: profileArgs,
      async run({ args }) {
        const param = { id: args.provider, profile: args.profile };
        await requirePrivateConfirmation("profile_delete", param);
        print(await safeCall(() => unwrap(api.$delete({ param }))));
      },
    }),
  };
}

export function modelPriceCommand(client: AriseApi) {
  return readCommand("prices", () => unwrap(client.hc.api["model-prices"].$get()));
}
