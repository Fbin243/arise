import type { ConnectionAttempt, OauthStatus, ProviderConnect } from "@arise/sdk/ports";
import type { Host } from "./opencode-client.js";
import { cancelConnection, connectProvider, connectionStatus } from "./provider-connect.js";
import { providerProfiles } from "./provider-profiles.js";
import { connectClaude } from "./claude-preparation.js";
import { ClaudeRuntimeError } from "./claude-diagnostics.js";

interface Pending {
  provider: string;
  label: string;
  staging: string;
  old?: string;
  restore?: string;
  previous?: string;
  native: boolean;
  created?: string;
  nativeConnected?: boolean;
  bound?: string;
  attempt?: ConnectionAttempt;
}

function failedSave(error: unknown): OauthStatus {
  return {
    status: "failed",
    message:
      error instanceof ClaudeRuntimeError ? error.message : "The new authentication could not be saved. The previous profile was kept.",
  };
}

export class ProviderAuthFlow {
  private readonly pending = new Map<string, Pending>();
  private readonly busy = new Set<string>();
  private readonly finished = new Map<string, { provider: string; status: OauthStatus }>();
  private readonly checking = new Map<string, Promise<OauthStatus>>();
  constructor(private readonly host: Host) {}

  async connect(provider: string, input: ProviderConnect): Promise<ConnectionAttempt | null> {
    if (this.busy.has(provider)) {
      const current = [...this.pending.values()].find((item) => item.provider === provider);
      if (!current?.attempt) throw new Error("Sign-in is starting. Wait a moment before trying again.");
      return {
        ...current.attempt,
        instructions: `Resuming the existing sign-in for ${current.label}. Finish or cancel it before connecting another profile.\n${current.attempt.instructions ?? ""}`,
      };
    }
    this.busy.add(provider);
    try {
      return await this.begin(provider, input);
    } catch (error) {
      this.busy.delete(provider);
      throw error;
    }
  }

  private async begin(provider: string, input: ProviderConnect): Promise<ConnectionAttempt | null> {
    const credentials = (await this.host.credential.list()).filter((item) => item.integrationID === provider);
    const old = credentials.find((item) => item.id === input.replaceProfile);
    if (input.replaceProfile && !old) throw new Error("Profile does not belong to this provider");
    const state: Pending = {
      provider,
      label: input.label ?? old?.label ?? provider,
      staging: `arise-connecting-${crypto.randomUUID()}`,
      native:
        provider === "claude-agent" &&
        ["claude-login", "claude-login-existing"].includes(input.methodId) &&
        this.host.claudeLogin !== undefined,
      ...(old ? { old: old.id } : {}),
    };
    const active = credentials.find((item) => item.active);
    if (active) state.previous = active.id;
    if (old && !old.active && active) state.restore = active.id;
    providerProfiles(this.host).connecting.add(state.staging);
    try {
      const attempt = await this.start(state, input);
      if (attempt) {
        state.attempt = attempt;
        this.finished.delete(attempt.attemptId);
        this.pending.set(attempt.attemptId, state);
      } else {
        await this.save(state);
        this.busy.delete(provider);
      }
      return attempt;
    } catch (error) {
      try {
        await this.rollback(state);
      } finally {
        this.unstage(state);
      }
      throw error;
    }
  }

  private start(state: Pending, input: ProviderConnect): Promise<ConnectionAttempt | null> {
    if (state.native && input.methodId === "claude-login-existing") return Promise.resolve(null);
    if (state.native && this.host.claudeLogin) return Promise.resolve(this.host.claudeLogin.start());
    return connectProvider(this.host, state.provider, { ...input, label: state.staging });
  }

  private async registerNative(state: Pending): Promise<void> {
    const directory = state.attempt === undefined ? undefined : this.host.claudeLogin?.directory(state.attempt.attemptId);
    if (
      directory !== undefined &&
      (this.host.nativeAccounts === undefined || this.host.withProvider === undefined || this.host.prepareNative === undefined)
    ) {
      throw new Error("Isolated native account routing is unavailable. The previous profile was kept.");
    }
    if (directory === undefined) await this.host.claudeLogin?.check();
    if (directory !== undefined) {
      try {
        await this.host.prepareNative?.(directory);
      } catch (cause) {
        throw new ClaudeRuntimeError("/api/integration/claude-agent/connect/external", cause);
      }
    }
    if (directory === undefined) {
      await connectClaude(this.host, state.staging);
    } else {
      await this.host.credential.create({
        integrationID: state.provider,
        value: { type: "external", methodID: "claude-login" },
        label: state.staging,
        activate: true,
      });
    }
    state.nativeConnected = true;
  }

  private async save(state: Pending): Promise<void> {
    if (state.native && !state.nativeConnected) await this.registerNative(state);
    const entries = await this.host.credential.list();
    const fresh = entries.filter(
      (item) => item.integrationID === state.provider && (item.id === state.created || item.label === state.staging),
    );
    if (fresh.length !== 1) throw new Error("Sign-in did not create one verified profile. The previous profile was kept.");
    const credential = fresh[0];
    if (!credential) throw new Error("Connected profile not found");
    state.created = credential.id;
    const directory = state.attempt === undefined ? undefined : this.host.claudeLogin?.directory(state.attempt.attemptId);
    providerProfiles(this.host).connecting.add(credential.id);
    await this.host.credential.update({ credentialID: credential.id, label: state.label });
    if (state.restore) await this.host.credential.activate({ credentialID: state.restore });
    if (directory !== undefined && state.attempt !== undefined) {
      if (this.host.claudeLogin?.status(state.attempt.attemptId).status !== "complete") throw new Error("Claude sign-in was cancelled");
      this.host.nativeAccounts?.bind(credential.id, directory);
      state.bound = credential.id;
    }
    if (state.old) await providerProfiles(this.host).remove(state.provider, state.old);
    if (state.bound !== undefined && state.attempt !== undefined) this.host.claudeLogin?.retain(state.attempt.attemptId);
    this.unstage(state);
  }

  status(provider: string, attempt: ConnectionAttempt): Promise<OauthStatus> {
    const finished = this.finished.get(attempt.attemptId);
    if (finished)
      return finished.provider === provider
        ? Promise.resolve(finished.status)
        : Promise.reject(new Error("Sign-in belongs to another provider"));
    const running = this.checking.get(attempt.attemptId);
    if (running !== undefined) {
      if (this.pending.get(attempt.attemptId)?.provider !== provider)
        return Promise.reject(new Error("Sign-in belongs to another provider"));
      return running;
    }
    const checking = this.poll(provider, attempt).finally(() => this.checking.delete(attempt.attemptId));
    this.checking.set(attempt.attemptId, checking);
    return checking;
  }

  private async poll(provider: string, attempt: ConnectionAttempt): Promise<OauthStatus> {
    const state = this.pending.get(attempt.attemptId);
    if (state && state.provider !== provider) throw new Error("Sign-in belongs to another provider");
    const status =
      state?.native && this.host.claudeLogin
        ? this.host.claudeLogin.status(attempt.attemptId)
        : await connectionStatus(this.host, provider, attempt);
    if (state && status.status === "complete") {
      try {
        if (state.native && this.host.claudeLogin) {
          await this.host.claudeLogin.persist(attempt.attemptId, () => this.save(state));
        } else {
          await this.save(state);
        }
      } catch (error) {
        const failed = failedSave(error);
        try {
          await this.rollback(state);
        } finally {
          this.clear(attempt.attemptId, state, failed);
        }
        return failed;
      }
      this.clear(attempt.attemptId, state, status);
    } else if (state && status.status !== "pending") {
      try {
        await this.rollback(state);
      } finally {
        this.clear(attempt.attemptId, state, status);
      }
    }
    return status;
  }

  private async rollback(state: Pending): Promise<void> {
    try {
      await this.rollbackCredentials(state);
    } finally {
      try {
        if (state.bound !== undefined) this.host.nativeAccounts?.unbind(state.bound);
      } finally {
        if (state.native && state.attempt !== undefined) await this.host.claudeLogin?.cancel(state.attempt.attemptId);
      }
    }
  }

  private async rollbackCredentials(state: Pending): Promise<void> {
    const entries = await this.host.credential.list();
    const fresh = entries.filter(
      (entry) =>
        entry.integrationID === state.provider && entry.id !== state.old && (entry.label === state.staging || entry.id === state.created),
    );
    for (const entry of fresh) await this.host.credential.remove({ credentialID: entry.id });
    if (fresh.some((entry) => entry.active) && state.previous && entries.some((entry) => entry.id === state.previous)) {
      await this.host.credential.activate({ credentialID: state.previous });
    }
  }

  private clear(id: string, state: Pending, status: OauthStatus): void {
    this.pending.delete(id);
    this.busy.delete(state.provider);
    this.unstage(state);
    this.finished.set(id, { provider: state.provider, status });
    if (this.finished.size > 100) {
      const first = this.finished.keys().next().value;
      if (first) this.finished.delete(first);
    }
  }

  private unstage(state: Pending): void {
    const connecting = providerProfiles(this.host).connecting;
    connecting.delete(state.staging);
    if (state.created) connecting.delete(state.created);
  }

  async cancel(provider: string, attempt: ConnectionAttempt): Promise<void> {
    await this.checking.get(attempt.attemptId);
    const finished = this.finished.get(attempt.attemptId);
    if (finished) {
      if (finished.provider !== provider) throw new Error("Sign-in belongs to another provider");
      return;
    }
    const state = this.pending.get(attempt.attemptId);
    if (state && state.provider !== provider) throw new Error("Sign-in belongs to another provider");
    if (state?.native && this.host.claudeLogin) await this.host.claudeLogin.cancel(attempt.attemptId);
    else await cancelConnection(this.host, provider, attempt);
    if (state) {
      try {
        await this.rollback(state);
      } finally {
        this.clear(attempt.attemptId, state, { status: "expired" });
      }
    }
  }
}
