export interface ModelEntry {
  ref: string;
  provider: string;
  name: string;
  variants?: string[];
  prices?: {
    tier?: { type: "context"; size: number };
    input: number;
    output: number;
    cache: { read: number; write: number };
  }[];
}

export interface ModelListing {
  available: ModelEntry[];
  errors: { provider: string; message: string }[];
}

export interface LoginMethod {
  id: string;
  kind: "key" | "oauth" | "command" | "external" | "env";
  label: string;
  form?: LoginField[];
  command?: string[];
  names?: string[];
}

export type LoginValue = string | number | boolean | string[];
export type LoginAnswer = Record<string, LoginValue>;

export interface LoginField {
  key: string;
  type: "string" | "number" | "integer" | "boolean" | "multiselect" | "external";
  title?: string;
  description?: string;
  required?: boolean;
  hidden?: boolean;
  when?: { key: string; op: "eq" | "neq"; value: string | number | boolean }[];
  default?: LoginValue;
  options?: { value: string; label: string; description?: string }[];
  custom?: boolean;
  placeholder?: string;
  format?: "email" | "uri" | "date" | "date-time";
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number | "Infinity" | "-Infinity" | "NaN";
  maximum?: number | "Infinity" | "-Infinity" | "NaN";
  minItems?: number;
  maxItems?: number;
  url?: string;
}

export interface ProviderConnect {
  kind: "key" | "oauth" | "command" | "external";
  methodId: string;
  key?: string;
  answer?: LoginAnswer;
  label?: string;
  replaceProfile?: string;
}

export interface ProfileUsageWindow {
  name: string;
  usedPercent: number;
  resetsAt?: number;
  periodSeconds?: number;
  scope?: string;
}

export interface ProfileUsage {
  status: "available" | "exhausted" | "unavailable";
  windows: ProfileUsageWindow[];
  checkedAt: number;
  message?: string;
  unauthorized?: boolean;
  plan?: string;
  resetCredits?: number;
}

export interface ProviderProfile {
  id: string;
  provider: string;
  label: string;
  method: "key" | "oauth" | "external";
  active: boolean;
  needsAuth: boolean;
  usage: ProfileUsage;
}

export interface ProfileSettings {
  autoSwitch: boolean;
}

export interface ConnectionAttempt {
  kind: "oauth" | "command";
  attemptId: string;
  url?: string;
  instructions?: string;
  needsCode?: boolean;
  paste?: boolean;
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
  url?: string;
}

export interface ProviderAuthPort {
  models(): Promise<ModelEntry[]>;
  listModels?(): Promise<ModelListing>;
  providers(): Promise<ProviderEntry[]>;
  connectKey(provider: string, key: string): Promise<void>;
  startOauth(provider: string, methodId: string): Promise<OauthAttempt>;
  oauthStatus(provider: string, attemptId: string): Promise<OauthStatus>;
  completeOauth(provider: string, attemptId: string, code?: string): Promise<void>;
  connect?(provider: string, input: ProviderConnect): Promise<ConnectionAttempt | null>;
  connectionStatus?(provider: string, attempt: ConnectionAttempt): Promise<OauthStatus>;
  cancelConnection?(provider: string, attempt: ConnectionAttempt): Promise<void>;
  profiles?(): Promise<ProviderProfile[]>;
  activateProfile?(provider: string, id: string): Promise<void>;
  renameProfile?(provider: string, id: string, label: string): Promise<void>;
  deleteProfile?(provider: string, id: string): Promise<void>;
  profileSettings?(): Promise<ProfileSettings>;
  setProfileSettings?(settings: ProfileSettings): Promise<ProfileSettings>;
}
