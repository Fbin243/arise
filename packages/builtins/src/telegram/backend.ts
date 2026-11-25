import { type ApiClient, unwrap } from "@arise/client";
import type { ProviderAuthPort } from "@arise/sdk";
import { type WorktreeListItem, formatWorktreeList } from "./worktree-format.js";

export type ControlAction = "approve" | "reject" | "stop" | "accept" | "retry";
export type SayKind = "answer" | "feedback" | "steer" | "reply";

export interface ChatQuestOptions {
  repo?: string;
  facts?: Record<string, unknown>;
  actor?: string;
  key?: string;
}

export interface ChatBackend {
  quest(prompt: string, opts: ChatQuestOptions): Promise<string>;
  status(): Promise<string>;
  show(prefix: string): Promise<string>;
  logs(prefix: string): Promise<string>;
  repos(): Promise<string>;
  act(action: ControlAction, prefix: string): Promise<string>;
  say(kind: SayKind, prefix: string, text: string): Promise<string>;
  workdirs(prefix: string): Promise<string>;
  switchWorkdir(prefix: string, target: string, confirm: boolean): Promise<{ text: string; needsConfirm: boolean }>;
  stopAll(): Promise<string>;
  resume(): Promise<string>;
}

const LOG_LINES = 200;
const TIMELINE_EVENTS = 12;

export function money(usd: number): string {
  return `$${usd.toFixed(2)}`;
}

export function resolveId(ids: string[], prefix: string): string {
  const hits = ids.filter((id) => id.startsWith(prefix));
  const [only] = hits;
  if (only === undefined) throw new Error(`unknown quest ${prefix}`);
  if (hits.length > 1) throw new Error(`ambiguous quest id ${prefix}`);
  return only;
}

export interface TimelineSource {
  id: string;
  title: string;
  status: string;
  lane: string;
  costUsd: number;
  events: { kind: string; detail: string }[];
}

export function timelineText(detail: TimelineSource): string {
  const lines = detail.events
    .slice(-TIMELINE_EVENTS)
    .map((e) => `${e.kind}: ${e.detail.replace(/[*`#]/g, "").replace(/\s+/g, " ").trim()}`);
  const head = `[${detail.id.slice(0, 8)}] ${detail.title}\n${detail.status} | ${detail.lane} | ${money(detail.costUsd)}`;
  return [head, ...lines].join("\n");
}

class HttpChatBackend implements ChatBackend {
  private readonly one: ApiClient["api"]["quests"][":id"];

  constructor(private readonly api: ApiClient) {
    this.one = api.api.quests[":id"];
  }

  private async idOf(prefix: string): Promise<string> {
    return resolveId(
      (await unwrap(this.api.api.quests.$get())).map((q) => q.id),
      prefix,
    );
  }

  private done(verb: string, id: string): string {
    return `${verb} ${id.slice(0, 8)}`;
  }

  async quest(prompt: string, opts: ChatQuestOptions): Promise<string> {
    const created = await unwrap(
      this.api.api.requests.$post({
        json: {
          text: prompt,
          source: "telegram",
          channel: "telegram",
          ...(opts.repo === undefined ? {} : { repo: opts.repo }),
          ...(opts.facts === undefined ? {} : { facts: opts.facts }),
          ...(opts.actor === undefined ? {} : { actor: opts.actor }),
          ...(opts.key === undefined ? {} : { key: opts.key }),
        },
      }),
    );
    return `quest ${created.id.slice(0, 8)} accepted`;
  }

  async status(): Promise<string> {
    const rows = await unwrap(this.api.api.quests.$get());
    if (rows.length === 0) return "no quests";
    return rows.map((r) => `[${r.id.slice(0, 8)}] ${r.status} ${money(r.costUsd)} ${r.title}`).join("\n");
  }

  async show(prefix: string): Promise<string> {
    const id = await this.idOf(prefix);
    return timelineText(await unwrap(this.one.$get({ param: { id } })));
  }

  async logs(prefix: string): Promise<string> {
    const id = await this.idOf(prefix);
    const lines = await unwrap(this.one.activity.$get({ param: { id }, query: { limit: String(LOG_LINES) } }));
    const text = lines.map((l) => `${new Date(l.ts).toISOString()} ${l.agent} ${l.kind === "tool" ? ">" : "-"} ${l.text}`);
    return text.length === 0 ? "no activity recorded" : text.join("\n");
  }

  async repos(): Promise<string> {
    const rows = (await unwrap(this.api.api.repos.$get())).map((r) => `${r.name} ${r.path}`);
    return rows.length === 0 ? "no repos" : rows.join("\n");
  }

  async act(action: ControlAction, prefix: string): Promise<string> {
    const id = await this.idOf(prefix);
    const param = { id };
    switch (action) {
      case "approve":
        await unwrap(this.one.decide.$post({ param, json: { choice: "approve" } }));
        return this.done("approved", id);
      case "reject":
        await unwrap(this.one.stop.$post({ param, json: { reason: "rejected by human" } }));
        return this.done("rejected", id);
      case "stop":
        await unwrap(this.one.stop.$post({ param, json: {} }));
        return this.done("stopped", id);
      case "retry":
        await unwrap(this.one.restart.$post({ param, json: {} }));
        return this.done("re-arise", id);
      case "accept":
        await unwrap(this.one.decide.$post({ param, json: { choice: "accept" } }));
        return this.done("accepted recommendations", id);
    }
  }

  async say(kind: SayKind, prefix: string, text: string): Promise<string> {
    const id = await this.idOf(prefix);
    const param = { id };
    if (kind === "answer") await unwrap(this.one.decide.$post({ param, json: { choice: "answer", note: text } }));
    else await unwrap(this.one.message.$post({ param, json: { text } }));
    return `sent to ${id.slice(0, 8)}`;
  }

  async workdirs(prefix: string): Promise<string> {
    const id = await this.idOf(prefix);
    const list: WorktreeListItem[] = await unwrap(this.one.worktrees.$get({ param: { id } }));
    return formatWorktreeList(list);
  }

  async switchWorkdir(prefix: string, target: string, confirm: boolean): Promise<{ text: string; needsConfirm: boolean }> {
    const id = await this.idOf(prefix);
    const res = await this.one.worktree.$post({ param: { id }, json: { target, confirm } });
    if (res.status === 409) {
      const body = await res.json();
      const reasons = "reasons" in body ? body.reasons : [];
      return { text: `confirmation needed:\n${reasons.map((r) => `- ${r}`).join("\n")}`, needsConfirm: true };
    }
    if (res.status === 422) {
      const body = await res.json();
      return { text: `refused: ${"error" in body ? body.error : "refused"}`, needsConfirm: false };
    }
    const body = await unwrap(res);
    return {
      text: `switched ${id.slice(0, 8)} to ${"worktree" in body ? body.worktree : ""} (${"branch" in body ? body.branch : ""})`,
      needsConfirm: false,
    };
  }

  async stopAll(): Promise<string> {
    await unwrap(this.api.api.stop.$post());
    return "global stop engaged";
  }

  async resume(): Promise<string> {
    await unwrap(this.api.api.resume.$post());
    return "global stop cleared";
  }
}

export function createChatBackend(api: ApiClient): ChatBackend {
  return new HttpChatBackend(api);
}

export function createHttpAccounts(api: ApiClient): ProviderAuthPort {
  const provider = api.api.providers[":id"];
  return {
    models: async () => (await unwrap(api.api.models.$get())).available,
    providers: () => unwrap(api.api.providers.$get()),
    async connectKey(id, key) {
      await unwrap(provider.key.$post({ param: { id }, json: { key } }));
    },
    startOauth: (id, methodId) => unwrap(provider.oauth.$post({ param: { id }, json: { methodId } })),
    async oauthStatus(id, attempt) {
      const { status, message } = await unwrap(provider.oauth[":attempt"].$get({ param: { id, attempt } }));
      return message === undefined ? { status } : { status, message };
    },
    async completeOauth(id, attempt, code) {
      await unwrap(provider.oauth[":attempt"].complete.$post({ param: { id, attempt }, json: code === undefined ? {} : { code } }));
    },
  };
}
