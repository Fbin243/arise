import { fallbackValue, ignoreFailure } from "@arise/sdk";
import { InlineKeyboard } from "grammy";
import type { LoginMethod, ProviderEntry } from "@arise/sdk";
import { methodLabel, OAUTH_WAIT_MS, type Options, type Origin, type Strings } from "./accounts-common.js";

export interface LoginFlow {
  show(): Promise<void>;
  withArgs(provider: string, key: string | undefined, origin: Origin): Promise<void>;
  callback(kind: string, a: string | undefined, b: string | undefined): Promise<string>;
  text(text: string, origin: Origin): Promise<boolean>;
}

type Pending = { kind: "key"; provider: string } | { kind: "code"; provider: string; attemptId: string };

export function createLoginFlow(opts: Options, t: Strings): LoginFlow {
  const { accounts, send } = opts;
  let pending: Pending | undefined;

  const finishConnected = async (provider: string): Promise<void> => {
    pending = undefined;
    await send(`${t.oauthDone} \`${provider}\``);
  };

  const pollOauth = async (provider: string, attemptId: string): Promise<void> => {
    const deadline = Date.now() + OAUTH_WAIT_MS;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, opts.pollMs ?? 3000));
      const s = await fallbackValue(accounts.oauthStatus(provider, attemptId), undefined, opts.warn);
      if (s === undefined || s.status === "pending") continue;
      if (s.status === "complete") await finishConnected(provider);
      else await send(s.status === "failed" ? `${t.oauthFailed} ${s.message ?? ""}` : t.oauthExpired);
      return;
    }
    await send(t.oauthExpired);
  };

  const beginMethod = async (provider: ProviderEntry, method: LoginMethod): Promise<void> => {
    if (method.kind === "key") {
      pending = { kind: "key", provider: provider.id };
      await send(t.sendKey);
      return;
    }
    const attempt = await accounts.startOauth(provider.id, method.id);
    await send(`${t.oauthOpen}\n${attempt.url}\n${attempt.instructions}${attempt.needsCode ? `\n${t.oauthCode}` : ""}`);
    if (attempt.needsCode) pending = { kind: "code", provider: provider.id, attemptId: attempt.attemptId };
    else void ignoreFailure(pollOauth(provider.id, attempt.attemptId), opts.warn);
  };

  const pickProvider = async (provider: ProviderEntry): Promise<void> => {
    const [only] = provider.methods;
    if (only === undefined) {
      await send(t.noMethods);
      return;
    }
    if (provider.methods.length === 1) {
      await beginMethod(provider, only);
      return;
    }
    const kb = new InlineKeyboard();
    const all = (await accounts.providers()).map((p) => p.id);
    provider.methods.forEach((m, index) => kb.text(methodLabel(m), `lm:${String(all.indexOf(provider.id))}:${String(index)}`).row());
    await send(`**${provider.name}**`, kb);
  };

  const showLogin = async (): Promise<void> => {
    const providers = await accounts.providers();
    const kb = new InlineKeyboard();
    providers.forEach((p, index) => {
      if (p.connected || p.methods.some((m) => m.kind === "oauth"))
        kb.text(`${p.connected ? "✅ " : ""}${p.name}`, `lp:${String(index)}`).row();
    });
    await send(`${t.pickLogin}\n${t.otherProviders}`, kb);
  };

  const loginWithArgs = async (provider: string, key: string | undefined, origin: Origin): Promise<void> => {
    const entry = (await accounts.providers()).find((p) => p.id === provider || p.name.toLowerCase() === provider.toLowerCase());
    if (entry === undefined) {
      await send(`${t.unknownProvider} ${provider}`);
      return;
    }
    if (key === undefined) {
      await pickProvider(entry);
      return;
    }
    await ignoreFailure(opts.remove(origin.messageId), opts.warn);
    await accounts.connectKey(entry.id, key);
    await send(`${t.keyStored} \`${entry.id}\``);
  };

  const loginCallback = async (kind: string, a: string | undefined, b: string | undefined): Promise<string> => {
    const providers = await accounts.providers();
    const provider = providers[Number(a)];
    if (provider === undefined) return t.expired;
    if (kind === "lp") await pickProvider(provider);
    else {
      const method = provider.methods[Number(b)];
      if (method === undefined) return t.expired;
      await beginMethod(provider, method);
    }
    return provider.name;
  };

  return {
    show: showLogin,
    withArgs: loginWithArgs,
    callback: loginCallback,
    async text(text, origin) {
      const current = pending;
      if (current === undefined || !origin.isPrivate) return false;
      pending = undefined;
      if (current.kind === "key") {
        await ignoreFailure(opts.remove(origin.messageId), opts.warn);
        await accounts.connectKey(current.provider, text.trim());
        await send(`${t.keyStored} \`${current.provider}\``);
      } else {
        await accounts.completeOauth(current.provider, current.attemptId, text.trim());
        await finishConnected(current.provider);
      }
      return true;
    },
  };
}
