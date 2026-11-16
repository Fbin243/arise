import type { InlineKeyboard } from "grammy";
import type { AccountsHost, LoginMethod, ModelEntry } from "@arise/core";

export type AccountsCommand =
  | { kind: "models" }
  | { kind: "model"; agent?: string; model?: string }
  | { kind: "modelReset" }
  | { kind: "login"; provider?: string; key?: string };

export interface Origin {
  isPrivate: boolean;
  messageId: number;
}

export interface AccountsUi {
  command(command: AccountsCommand, origin: Origin): Promise<void>;
  callback(parts: string[], isPrivate: boolean): Promise<string | undefined>;
  text(text: string, origin: Origin): Promise<boolean>;
}

export type Strings = typeof STRINGS.en;

export interface Options {
  accounts: AccountsHost;
  locale: string;
  send: (text: string, markup?: InlineKeyboard) => Promise<void>;
  remove: (messageId: number) => Promise<void>;
  pollMs?: number;
}

export const OAUTH_WAIT_MS = 5 * 60 * 1000;
export const MAX_MODEL_BUTTONS = 60;

export const STRINGS = {
  en: {
    pickAgent: "Choose an agent to change:",
    allAgents: "All agents",
    reset: "Reset to config",
    pickProvider: "Choose a provider:",
    pickModel: "Choose a model:",
    pickLogin: "Providers (✅ connected). Choose one to log in:",
    otherProviders: "Any other provider: /login <provider> <api key>",
    privateOnly: "Login is only allowed in a private chat with the bot.",
    sendKey: "Send the API key as your next message. I will delete it right away.",
    keyStored: "API key saved for",
    oauthOpen: "Open this link to sign in:",
    oauthCode: "After signing in, send the code as your next message.",
    oauthDone: "Connected:",
    oauthFailed: "Login failed:",
    oauthExpired: "Login link expired.",
    noMethods: "This provider has no supported login method here.",
    unknownProvider: "Unknown provider",
    expired: "expired",
  },
  vi: {
    pickAgent: "Chọn agent muốn đổi:",
    allAgents: "Tất cả agent",
    reset: "Về mặc định",
    pickProvider: "Chọn provider:",
    pickModel: "Chọn model:",
    pickLogin: "Các provider (✅ đã kết nối). Chọn một cái để đăng nhập:",
    otherProviders: "Provider khác: /login <provider> <api key>",
    privateOnly: "Chỉ đăng nhập được trong chat riêng với bot.",
    sendKey: "Gửi API key ở tin nhắn tiếp theo. Tôi sẽ xoá tin đó ngay.",
    keyStored: "Đã lưu API key cho",
    oauthOpen: "Mở link này để đăng nhập:",
    oauthCode: "Đăng nhập xong, gửi code ở tin nhắn tiếp theo.",
    oauthDone: "Đã kết nối:",
    oauthFailed: "Đăng nhập thất bại:",
    oauthExpired: "Link đăng nhập đã hết hạn.",
    noMethods: "Provider này chưa có cách đăng nhập được hỗ trợ.",
    unknownProvider: "Không có provider",
    expired: "đã hết hạn",
  },
};

export function sorted<T>(items: T[], key: (item: T) => string): T[] {
  return [...items].sort((a, b) => key(a).localeCompare(key(b)));
}

export function providersOf(models: ModelEntry[]): string[] {
  return sorted([...new Set(models.map((m) => m.provider))], (p) => p);
}

export function methodLabel(method: LoginMethod): string {
  return `${method.kind === "key" ? "🔑" : "🌐"} ${method.label}`;
}
