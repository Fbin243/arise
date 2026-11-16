export interface ModelEntry {
  ref: string;
  provider: string;
  name: string;
}

export interface LoginMethod {
  id: string;
  kind: "key" | "oauth";
  label: string;
}

export interface ProviderEntry {
  id: string;
  name: string;
  connected: boolean;
  methods: LoginMethod[];
}

export interface OauthAttempt {
  attemptId: string;
  url: string;
  instructions: string;
  needsCode: boolean;
}

export interface OauthStatus {
  status: "pending" | "complete" | "failed" | "expired";
  message?: string;
}

export interface AccountsPort {
  models(): Promise<ModelEntry[]>;
  providers(): Promise<ProviderEntry[]>;
  connectKey(provider: string, key: string): Promise<void>;
  startOauth(provider: string, methodId: string): Promise<OauthAttempt>;
  oauthStatus(provider: string, attemptId: string): Promise<OauthStatus>;
  completeOauth(provider: string, attemptId: string, code?: string): Promise<void>;
}

export interface ModelSetting {
  agent: string;
  role: string;
  model: string;
  overridden: boolean;
}

export interface AccountsHost extends AccountsPort {
  modelSettings(): ModelSetting[];
  setModel(agent: string, model: string): Promise<string>;
  resetModels(): string;
}

export const ALL_AGENTS = "all";
