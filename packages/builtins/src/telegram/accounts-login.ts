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

class Login implements LoginFlow {
  private pending: Pending | undefined;

  constructor(
    private readonly opts: Options,
    private readonly t: Strings,
  ) {}

  private send(text: string, markup?: InlineKeyboard): Promise<void> {
    return this.opts.send(text, markup);
  }

  private async finishConnected(provider: string): Promise<void> {
    this.pending = undefined;
    await this.send(`${this.t.oauthDone} \`${provider}\``);
  }

  private async pollOauth(provider: string, attemptId: string): Promise<void> {
    const deadline = Date.now() + OAUTH_WAIT_MS;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, this.opts.pollMs ?? 3000));
      const s = await fallbackValue(this.opts.accounts.oauthStatus(provider, attemptId), undefined, this.opts.warn);
      if (s === undefined || s.status === "pending") continue;
      if (s.status === "complete") await this.finishConnected(provider);
      else await this.send(s.status === "failed" ? `${this.t.oauthFailed} ${s.message ?? ""}` : this.t.oauthExpired);
      return;
    }
    await this.send(this.t.oauthExpired);
  }

  private async beginMethod(provider: ProviderEntry, method: LoginMethod): Promise<void> {
    const { t } = this;
    if (method.kind !== "key" && method.kind !== "oauth") {
      await this.send(`${provider.name}: ${method.label}\nOpen Providers in the dashboard to use this method.`);
      return;
    }
    if (method.kind === "key") {
      this.pending = { kind: "key", provider: provider.id };
      await this.send(t.sendKey);
      return;
    }
    const attempt = await this.opts.accounts.startOauth(provider.id, method.id);
    await this.send(`${t.oauthOpen}\n${attempt.url}\n${attempt.instructions}${attempt.needsCode ? `\n${t.oauthCode}` : ""}`);
    if (attempt.needsCode) this.pending = { kind: "code", provider: provider.id, attemptId: attempt.attemptId };
    else void ignoreFailure(this.pollOauth(provider.id, attempt.attemptId), this.opts.warn);
  }

  private async pickProvider(provider: ProviderEntry): Promise<void> {
    const [only] = provider.methods;
    if (only === undefined) {
      await this.send(this.t.noMethods);
      return;
    }
    if (provider.methods.length === 1) {
      await this.beginMethod(provider, only);
      return;
    }
    const kb = new InlineKeyboard();
    const all = (await this.opts.accounts.providers()).map((p) => p.id);
    provider.methods.forEach((m, index) => kb.text(methodLabel(m), `lm:${String(all.indexOf(provider.id))}:${String(index)}`).row());
    await this.send(`**${provider.name}**`, kb);
  }

  async show(): Promise<void> {
    const providers = await this.opts.accounts.providers();
    const kb = new InlineKeyboard();
    providers.forEach((p, index) => {
      if (p.connected || p.methods.some((m) => m.kind === "oauth"))
        kb.text(`${p.connected ? "✅ " : ""}${p.name}`, `lp:${String(index)}`).row();
    });
    await this.send(`${this.t.pickLogin}\n${this.t.otherProviders}`, kb);
  }

  async withArgs(provider: string, key: string | undefined, origin: Origin): Promise<void> {
    const entry = (await this.opts.accounts.providers()).find((p) => p.id === provider || p.name.toLowerCase() === provider.toLowerCase());
    if (entry === undefined) {
      await this.send(`${this.t.unknownProvider} ${provider}`);
      return;
    }
    if (key === undefined) {
      await this.pickProvider(entry);
      return;
    }
    await ignoreFailure(this.opts.remove(origin.messageId), this.opts.warn);
    await this.opts.accounts.connectKey(entry.id, key);
    await this.send(`${this.t.keyStored} \`${entry.id}\``);
  }

  async callback(kind: string, a: string | undefined, b: string | undefined): Promise<string> {
    const providers = await this.opts.accounts.providers();
    const provider = providers[Number(a)];
    if (provider === undefined) return this.t.expired;
    if (kind === "lp") await this.pickProvider(provider);
    else {
      const method = provider.methods[Number(b)];
      if (method === undefined) return this.t.expired;
      await this.beginMethod(provider, method);
    }
    return provider.name;
  }

  async text(text: string, origin: Origin): Promise<boolean> {
    const current = this.pending;
    if (current === undefined || !origin.isPrivate) return false;
    this.pending = undefined;
    if (current.kind === "key") {
      await ignoreFailure(this.opts.remove(origin.messageId), this.opts.warn);
      await this.opts.accounts.connectKey(current.provider, text.trim());
      await this.send(`${this.t.keyStored} \`${current.provider}\``);
    } else {
      await this.opts.accounts.completeOauth(current.provider, current.attemptId, text.trim());
      await this.finishConnected(current.provider);
    }
    return true;
  }
}

export function createLoginFlow(opts: Options, t: Strings): LoginFlow {
  return new Login(opts, t);
}
