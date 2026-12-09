import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { CatalogsRepo } from "./catalogs.js";
import { AgentSessionsRepo } from "./agent-sessions.js";
import { ChangesRepo } from "./changes.js";
import { ChatsRepo } from "./chats.js";
import { CostsRepo } from "./costs.js";
import { CronRepo } from "./cron.js";
import { type Db, openDb } from "./db.js";
import { DeliveriesRepo, WebhookDeliveriesRepo } from "./deliveries.js";
import { EventsRepo } from "./events.js";
import { FactsRepo } from "./facts.js";
import { LabelsRepo } from "./labels.js";
import { LinksRepo } from "./links.js";
import { OutputsRepo } from "./outputs.js";
import { QuestEventsRepo } from "./quest-events.js";
import { QuestsRepo } from "./quests.js";
import { ReposRepo } from "./repos.js";
import { StepStateRepo } from "./step-state.js";
import { StepsRepo } from "./steps.js";
import { TransitionsRepo } from "./transitions.js";
import { withTx } from "./uow.js";
import { JobsRepo } from "./jobs.js";
import type { StorePort } from "./port.js";
import { SemaphoresRepo } from "./semaphores.js";
import { SubscriptionsRepo } from "./subscriptions.js";
import { TriggersRepo } from "./triggers.js";
import { WatchRepo } from "./watches.js";
import { WaitBindingsRepo } from "./wait-bindings.js";

export interface StoreOptions {
  outputKeys?: readonly string[];
  onBackup?: ((path: string) => void) | undefined;
}

export class Store implements StorePort {
  readonly catalogs: CatalogsRepo;
  private readonly db: Db;
  readonly repos: ReposRepo;
  readonly quests: QuestsRepo;
  readonly steps: StepsRepo;
  readonly questEvents: QuestEventsRepo;
  readonly events: EventsRepo;
  readonly costs: CostsRepo;
  readonly outputs: OutputsRepo;
  readonly facts: FactsRepo;
  readonly stepState: StepStateRepo;
  readonly transitions: TransitionsRepo;
  readonly links: LinksRepo;
  readonly labels: LabelsRepo;
  readonly deliveries: DeliveriesRepo;
  readonly webhookDeliveries: WebhookDeliveriesRepo;
  readonly changes: ChangesRepo;
  readonly cron: CronRepo;
  readonly watches: WatchRepo;
  readonly jobs: JobsRepo;
  readonly subscriptions: SubscriptionsRepo;
  readonly triggers: TriggersRepo;
  readonly waits: WaitBindingsRepo;
  readonly semaphores: SemaphoresRepo;
  readonly agentSessions: AgentSessionsRepo;
  readonly chats: ChatsRepo;
  afterTx: (() => void) | undefined;
  private applying = false;

  constructor(file = ":memory:", options: StoreOptions = {}) {
    this.db = openDb(file, options.onBackup);
    this.catalogs = new CatalogsRepo(this.db);
    this.repos = new ReposRepo(this.db);
    this.quests = new QuestsRepo(this.db);
    this.steps = new StepsRepo(this.db);
    this.questEvents = new QuestEventsRepo(this.db);
    this.events = new EventsRepo(this.db);
    this.costs = new CostsRepo(this.db);
    this.outputs = new OutputsRepo(this.db);
    this.facts = new FactsRepo(this.db, this.outputs, options.outputKeys);
    this.stepState = new StepStateRepo(this.db);
    this.transitions = new TransitionsRepo(this.db);
    this.links = new LinksRepo(this.db);
    this.labels = new LabelsRepo(this.db);
    this.deliveries = new DeliveriesRepo(this.db);
    this.webhookDeliveries = new WebhookDeliveriesRepo(this.db);
    this.changes = new ChangesRepo(this.db);
    this.cron = new CronRepo(this.db);
    this.watches = new WatchRepo(this.db);
    this.jobs = new JobsRepo(this.db);
    this.subscriptions = new SubscriptionsRepo(this.db);
    this.triggers = new TriggersRepo(this.db);
    this.waits = new WaitBindingsRepo(this.db);
    this.semaphores = new SemaphoresRepo(this.db);
    this.agentSessions = new AgentSessionsRepo(this.db);
    this.chats = new ChatsRepo(this.db);
  }

  id(): string {
    return randomUUID();
  }

  addEvent(event: Parameters<EventsRepo["add"]>[0], label?: string) {
    const { key, name } = event;
    if (key === undefined || label === undefined) return this.events.add(event);
    return withTx(this.db, () => {
      const stored = this.events.add(event);
      this.db.run(
        this.db.qb
          .updateTable("events")
          .set({ key_label: label })
          .where("name", "=", name)
          .where("key", "=", key)
          .where("key_label", "is", null),
      );
      return stored;
    });
  }

  eventKeys(name: string, prefix: string, labels: readonly string[] = []): string[] {
    const pattern = `${prefix.replaceAll("[", "[[]").replaceAll("?", "[?]").replaceAll("*", "[*]")}*`;
    const query = this.db.qb
      .selectFrom("events")
      .select("key")
      .where("name", "=", name)
      .where("key", "is not", null)
      .where(sql<boolean>`key GLOB ${pattern}`);
    const rows = this.db.all(labels.length === 0 ? query : query.where("key_label", "in", labels));
    return rows.flatMap(({ key }) => (key === null ? [] : [key]));
  }

  inTransaction(): boolean {
    return this.db.raw.inTransaction;
  }

  withTx<T>(fn: () => T): T {
    if (this.db.raw.inTransaction || this.applying) return fn();
    const result = withTx(this.db, fn);
    this.applying = true;
    try {
      this.afterTx?.();
    } finally {
      this.applying = false;
    }
    return result;
  }

  integrity(): string | undefined {
    return this.db.quickCheck();
  }

  close(): void {
    this.db.close();
  }
}
