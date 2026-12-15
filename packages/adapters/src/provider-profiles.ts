import type { ProfileSettings, ProfileUsage, ProviderProfile } from "@arise/sdk/ports";
import type { Host } from "./opencode-client.js";
import { selectProfile } from "./profile-selection.js";
import { memoryProfileSettings, type ProfileSettingsStore } from "./profile-settings.js";
import { readProfileUsage } from "./profile-usage.js";
import { defaultClaudeHostSources } from "./profile-usage-host.js";
import { claudeQuota } from "./claude-quota.js";

type Credential = Awaited<ReturnType<Host["credential"]["list"]>>[number];
interface QuotaError {
  type?: string;
  message: string;
  status?: number;
  response?: { body: string };
  retryAfterMs?: number;
}
const EXPIRY_SKEW_MS = 30_000;
const SIGN_IN_MESSAGE = "Sign-in expired. Sign in again to restore access.";
interface Selection {
  id?: string;
  switched: boolean;
}
const managers = new WeakMap<Host, ProviderProfiles>();

function bodyStatus(body: string | undefined): number | undefined {
  if (body === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const { status_code, status } = parsed as { status_code?: unknown; status?: unknown };
    const value = status_code ?? status;
    return typeof value === "number" ? value : undefined;
  } catch {
    return undefined;
  }
}

export function isQuotaError(error: QuotaError): boolean {
  const status = error.status ?? bodyStatus(error.response?.body);
  if (status === undefined || ![400, 402, 403, 429].includes(status)) return false;
  return /insufficient_quota|usage_limit_reached|quota_exceeded|billing_hard_limit_reached|credit balance is too low/i.test(
    `${error.type} ${error.message} ${error.response?.body ?? ""}`,
  );
}

export function isAuthError(error: QuotaError): boolean {
  return (error.status ?? bodyStatus(error.response?.body)) === 401;
}

function accessOf(credential: Credential): string {
  const value = credential.value as { access?: unknown; key?: unknown };
  if (typeof value.access === "string") return value.access;
  return typeof value.key === "string" ? value.key : "";
}

function expired(credential: Credential, now: number): boolean {
  const value = credential.value as { type: string; expires?: unknown };
  return value.type === "oauth" && typeof value.expires === "number" && value.expires - EXPIRY_SKEW_MS <= now;
}

export class ProviderProfiles {
  readonly connecting = new Set<string>();
  private readonly usage = new Map<string, ProfileUsage>();
  private readonly blockedUntil = new Map<string, number>();
  private readonly pending = new Map<string, Promise<string | undefined>>();
  private readonly rejected = new Map<string, string>();
  private readonly reading = new Map<string, Promise<ProfileUsage>>();
  constructor(
    private readonly host: Host,
    private readonly readUsage: (credential: Credential) => Promise<ProfileUsage> = readProfileUsage,
    private readonly store: ProfileSettingsStore = memoryProfileSettings(),
  ) {}

  private async quota(credential: Credential): Promise<ProfileUsage> {
    const cached = this.usage.get(credential.id);
    if (cached && (Date.now() - cached.checkedAt < 60_000 || (this.blockedUntil.get(credential.id) ?? 0) > Date.now())) return cached;
    const existing = this.reading.get(credential.id);
    if (existing !== undefined) return existing;
    const reading = this.readChecked(credential).then((result) => {
      this.usage.set(credential.id, result);
      this.blockedUntil.delete(credential.id);
      return result;
    });
    this.reading.set(credential.id, reading);
    try {
      return await reading;
    } finally {
      this.reading.delete(credential.id);
    }
  }

  private async reload(credential: Credential): Promise<Credential> {
    const [credentials] = await Promise.all([this.host.credential.list(), this.host.integration.list()]);
    return credentials.find((item) => item.id === credential.id) ?? credential;
  }

  private async readChecked(credential: Credential): Promise<ProfileUsage> {
    let current = expired(credential, Date.now()) ? await this.reload(credential) : credential;
    let usage = await this.readUsage(current);
    if (usage.unauthorized === true) {
      const reloaded = await this.reload(current);
      if (accessOf(reloaded) !== accessOf(current)) {
        current = reloaded;
        usage = await this.readUsage(current);
      }
    }
    if (usage.unauthorized === true) {
      this.rejected.set(credential.id, accessOf(current));
      return { ...usage, message: SIGN_IN_MESSAGE };
    }
    this.rejected.delete(credential.id);
    return usage;
  }

  private rejectedNow(credential: Credential): boolean {
    const known = this.rejected.get(credential.id);
    return known !== undefined && known === accessOf(credential);
  }

  async reportAuthFailure(provider: string, id: string): Promise<void> {
    const credential = (await this.host.credential.list()).find((item) => item.id === id && item.integrationID === provider);
    if (!credential) return;
    this.rejected.set(id, accessOf(credential));
    this.usage.set(id, { status: "unavailable", windows: [], checkedAt: Date.now(), unauthorized: true, message: SIGN_IN_MESSAGE });
  }

  async list(): Promise<ProviderProfile[]> {
    const [credentials, integrations] = await Promise.all([this.host.credential.list(), this.host.integration.list()]);
    return Promise.all(
      credentials
        .filter((credential) => !this.connecting.has(credential.label) && !this.connecting.has(credential.id))
        .map(async (credential): Promise<ProviderProfile> => {
          const connection = integrations.data
            .find((item) => item.id === credential.integrationID)
            ?.connections.find((item) => item.type === "credential" && item.id === credential.id);
          const usage = await this.displayUsage(credential);
          return {
            id: credential.id,
            provider: credential.integrationID,
            label: credential.label,
            active: credential.active,
            method: credential.value.type,
            needsAuth: await this.needsAuth(credential, connection?.status?.status === "needs_auth"),
            usage,
          };
        }),
    );
  }

  private async needsAuth(credential: Credential, reported: boolean): Promise<boolean> {
    const native = this.host.nativeAccounts?.directory(credential.id) !== undefined;
    const runtime = native ? !((await this.host.nativeAuth?.(credential.id)) ?? true) : reported;
    return runtime || this.rejectedNow(credential);
  }

  private async displayUsage(credential: Credential): Promise<ProfileUsage> {
    const usage = await this.quota(credential);
    if (credential.integrationID !== "claude-agent") return usage;
    const identity =
      this.host.nativeAccounts?.directory(credential.id) === undefined ? "Shared Claude Code login." : "Isolated Claude Code account.";
    return { ...usage, message: [identity, usage.message].filter(Boolean).join(" ") };
  }

  private async owned(provider: string, id: string): Promise<Credential> {
    const credential = (await this.host.credential.list()).find((item) => item.id === id && item.integrationID === provider);
    if (!credential) throw new Error("Profile does not belong to this provider");
    return credential;
  }

  async activate(provider: string, id: string): Promise<void> {
    await this.owned(provider, id);
    await this.host.credential.activate({ credentialID: id });
  }

  async rename(provider: string, id: string, label: string): Promise<void> {
    await this.owned(provider, id);
    await this.host.credential.update({ credentialID: id, label });
  }

  async remove(provider: string, id: string): Promise<void> {
    await this.owned(provider, id);
    await this.host.credential.remove({ credentialID: id });
    this.usage.delete(id);
    this.rejected.delete(id);
    this.blockedUntil.delete(id);
  }

  async prepare(provider: string, error?: QuotaError, expected?: string): Promise<string | undefined> {
    return (await this.serialize(provider, error, expected)).id;
  }

  async report(provider: string, error: QuotaError, expected?: string): Promise<string | undefined> {
    const selection = await this.serialize(provider, error, expected);
    return selection.switched ? selection.id : undefined;
  }

  settings(): ProfileSettings {
    return this.store.read();
  }

  updateSettings(settings: ProfileSettings): ProfileSettings {
    return this.store.write(settings);
  }

  private serialize(provider: string, error?: QuotaError, expected?: string): Promise<Selection> {
    const previous = this.pending.get(provider) ?? Promise.resolve();
    const select = () => this.selectAvailable(provider, error, expected);
    const next = previous.then(select, select);
    const tail = next.then(
      (selection) => selection.id,
      () => undefined,
    );
    this.pending.set(provider, tail);
    return next.finally(() => {
      if (this.pending.get(provider) === tail) this.pending.delete(provider);
    });
  }

  private candidates(provider: string, credentials: ProviderProfile[], excluded: string): ProviderProfile[] {
    return credentials
      .filter((item) => item.id !== excluded && (provider !== "claude-agent" || this.host.nativeAccounts?.directory(item.id) !== undefined))
      .map((item) => ({ ...item, active: provider === "claude-agent" ? false : item.active }));
  }

  private canRotate(provider: string, credential: string): boolean {
    if (!this.store.read().autoSwitch) return false;
    return (
      provider !== "claude-agent" ||
      (this.host.nativeAccounts?.directory(credential) !== undefined && this.host.switchNativeAccount !== undefined)
    );
  }

  private async selectAvailable(provider: string, error?: QuotaError, expected?: string): Promise<Selection> {
    const failure = provider === "claude-agent" && error !== undefined ? claudeQuota(error) : error;
    const credentials = (await this.list()).filter((item) => item.provider === provider);
    const nativeReport = provider === "claude-agent" && error !== undefined;
    const active = credentials.find((item) => (nativeReport && expected !== undefined ? item.id === expected : item.active));
    if (!active) return { switched: false };
    const rotate = this.canRotate(provider, active.id);
    if (expected !== undefined && active.id !== expected) return { id: active.id, switched: rotate };
    if (failure && isQuotaError(failure)) {
      const reset = Math.max(60_000, failure.retryAfterMs ?? 300_000);
      this.blockedUntil.set(active.id, Date.now() + reset);
      this.usage.set(active.id, { status: "exhausted", windows: [], checkedAt: Date.now(), message: "Provider reported exhausted quota." });
    } else if (active.usage.status !== "exhausted") return { id: active.id, switched: false };
    const candidate = rotate ? selectProfile(this.candidates(provider, credentials, active.id), Date.now()) : undefined;
    if (candidate && !credentials.some((item) => item.id === candidate.id && item.active)) await this.activate(provider, candidate.id);
    return { id: candidate?.id ?? active.id, switched: candidate !== undefined };
  }
}

export function providerProfiles(host: Host): ProviderProfiles {
  const existing = managers.get(host);
  if (existing) return existing;
  const manager = new ProviderProfiles(
    host,
    (credential) =>
      readProfileUsage(
        credential,
        fetch,
        host.claudeUsageSources?.(credential.id) ?? defaultClaudeHostSources(host.nativeAccounts?.directory(credential.id)),
      ),
    host.profileSettings,
  );
  managers.set(host, manager);
  return manager;
}
