import type { Host } from "../opencode-client.js";
import type { RuntimeForm, RuntimeFormsPort } from "@arise/sdk/ports";
import { z } from "zod";

const option = z.object({ value: z.string(), label: z.string(), description: z.string().optional() });
const field = z.object({
  key: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  type: z.string(),
  custom: z.boolean().optional(),
  minItems: z.number().optional(),
  maxItems: z.number().optional(),
  options: z.array(option).optional(),
});
const info = z.object({ id: z.string(), sessionID: z.string(), title: z.string(), fields: z.array(field) });
const listing = z.object({ data: z.array(info) });

function toForm(value: z.infer<typeof info>): RuntimeForm {
  return { ...value, fields: value.fields.map((item) => ({ ...item, title: item.title ?? item.key })) };
}

export class RuntimeFormError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface FormHost {
  endpoint?: Host["endpoint"];
  formsEndpoint?: Host["endpoint"];
  sessions: { get(input: { sessionID: string }): Promise<{ metadata?: Record<string, unknown> | undefined }> };
}

export function createRuntimeForms(host: FormHost, settled?: (sessionId: string, formId: string) => void): RuntimeFormsPort {
  async function request(path: string, body?: Record<string, unknown>): Promise<unknown> {
    const endpoint = host.formsEndpoint ?? host.endpoint;
    if (endpoint === undefined) throw new RuntimeFormError("runtime forms unavailable", 503);
    const response = await endpoint.request(`${endpoint.url}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...endpoint.headers, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new RuntimeFormError("runtime form request failed", response.status);
    return response.status === 204 ? undefined : response.json();
  }

  async function owned(questId: string, sessionId: string): Promise<string> {
    const session = await host.sessions.get({ sessionID: sessionId });
    if (session.metadata?.["questId"] !== questId) throw new RuntimeFormError("session does not belong to quest", 404);
    return `/api/session/${encodeURIComponent(sessionId)}/form`;
  }

  return {
    async list(questId, sessionId) {
      return listing.parse(await request(await owned(questId, sessionId))).data.map(toForm);
    },
    async reply(input: { questId: string; sessionId: string; formId: string; answer: Record<string, unknown> }): Promise<void> {
      const path = await owned(input.questId, input.sessionId);
      await request(`${path}/${encodeURIComponent(input.formId)}/reply`, { answer: input.answer });
      settled?.(input.sessionId, input.formId);
    },
  };
}

interface RunForms {
  questId: string;
  sessionId: string;
  forms: Map<string, RuntimeForm>;
  timer: ReturnType<typeof setInterval>;
  revision: number;
  reading: boolean;
}

const FORM_REFRESH_MS = 5_000;

export class PendingForms {
  private readonly sessions = new Map<string, RunForms>();
  private readonly quests = new Map<string, Set<RunForms>>();
  private readonly listeners = new Set<(questId: string) => void>();

  constructor(
    private readonly read: RuntimeFormsPort["list"],
    private readonly warn: (message: string) => void,
  ) {}

  forQuest = (questId: string): RuntimeForm[] => [...(this.quests.get(questId) ?? [])].flatMap((run) => [...run.forms.values()]);

  subscribe(listener: (questId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(run: RunForms): void {
    for (const listener of this.listeners) listener(run.questId);
  }

  private async refresh(run: RunForms): Promise<void> {
    if (run.reading) return;
    const revision = run.revision;
    run.reading = true;
    try {
      const forms = (await this.read(run.questId, run.sessionId)).filter((form) => form.sessionID === run.sessionId);
      if (this.sessions.get(run.sessionId) !== run || revision !== run.revision) return;
      if (JSON.stringify(forms) === JSON.stringify([...run.forms.values()])) return;
      run.forms = new Map(forms.map((form) => [form.id, form]));
      this.changed(run);
    } catch (error) {
      if (this.sessions.get(run.sessionId) === run) this.warn(`Runtime form refresh failed: ${String(error)}`);
    } finally {
      run.reading = false;
    }
  }

  track(questId: string, sessionId: string): () => void {
    this.endCurrent(sessionId)();
    const run: RunForms = {
      questId,
      sessionId,
      forms: new Map(),
      revision: 0,
      reading: false,
      timer: setInterval(() => {
        void this.refresh(run);
      }, FORM_REFRESH_MS).unref(),
    };
    const owned = this.quests.get(questId) ?? new Set<RunForms>();
    owned.add(run);
    this.quests.set(questId, owned);
    this.sessions.set(sessionId, run);
    void this.refresh(run);
    return this.endCurrent(sessionId);
  }

  endCurrent(sessionId: string): () => void {
    const run = this.sessions.get(sessionId);
    return () => {
      if (run !== undefined && this.sessions.get(sessionId) === run) this.end(run);
    };
  }

  close(): void {
    for (const run of this.sessions.values()) this.end(run);
  }

  private end(run: RunForms): void {
    clearInterval(run.timer);
    this.sessions.delete(run.sessionId);
    const owned = this.quests.get(run.questId);
    owned?.delete(run);
    if (owned?.size === 0) this.quests.delete(run.questId);
    if (run.forms.size > 0) this.changed(run);
  }

  open(form: RuntimeForm): void {
    const run = this.sessions.get(form.sessionID);
    if (run === undefined) return;
    run.revision += 1;
    if (run.forms.has(form.id)) return;
    run.forms.set(form.id, form);
    this.changed(run);
  }

  settle = (sessionId: string, formId: string): void => {
    const run = this.sessions.get(sessionId);
    if (run === undefined) return;
    run.revision += 1;
    if (run.forms.delete(formId)) this.changed(run);
  };

  reconcile(): void {
    for (const run of this.sessions.values()) void this.refresh(run);
  }
}

export function watchRuntimeForms(host: Host, forms: PendingForms, warn: (message: string) => void): () => void {
  const controller = new AbortController();
  const read = async () => {
    for await (const event of host.event.subscribe({
      types: ["form.created", "form.replied", "form.cancelled"],
      signal: controller.signal,
    })) {
      switch (event.type) {
        case "server.connected":
          forms.reconcile();
          break;
        case "form.created":
          forms.open(toForm(info.parse(event.data.form)));
          break;
        case "form.replied":
        case "form.cancelled":
          forms.settle(event.data.sessionID, event.data.id);
          break;
      }
    }
  };
  const run = async () => {
    while (!controller.signal.aborted) {
      try {
        await read();
      } catch (error) {
        if (!controller.signal.aborted) warn(`Runtime form subscription failed: ${String(error)}`);
      }
      if (!controller.signal.aborted) await Bun.sleep(250);
    }
  };
  void run().catch((error: unknown) => warn(`Runtime form watcher failed: ${String(error)}`));
  return () => controller.abort();
}
