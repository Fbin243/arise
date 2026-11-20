import { randomUUID } from "node:crypto";
import { ChangesRepo } from "./changes.js";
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
import { WatchRepo } from "./watches.js";

export type { WatchRepo };

export type { ChangeRow } from "./changes.js";
export type { CostGroup, CostGroupRow, CostSessionRow, NewCost } from "./costs.js";
export { COST_GROUPS } from "./costs.js";
export type { CronRunRow, CronStateRow, NewCronRun } from "./cron.js";
export type { WebhookDeliveryOutcome, WebhookDeliveryRow } from "./deliveries.js";
export { isReservedFactKey, QUEST_SCOPE } from "./reserved-keys.js";
export type { QuestEventRow } from "./quest-events.js";
export type { NewQuest, QuestPatch, QuestRow } from "./quests.js";
export { repoIdOf } from "./quests.js";
export type { RepoRow } from "./repos.js";
export type { RunStatus, RunTrigger, StepStateName, StepStatus } from "./schema.js";
export type { NewTransition, TransitionRow } from "./transitions.js";
export type { CounterKind, StepStateRow } from "./step-state.js";
export type { QuestStepRow } from "./steps.js";

export interface StoreOptions {
  outputKeys?: readonly string[];
}

export class Store {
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

  constructor(file = ":memory:", options: StoreOptions = {}) {
    this.db = openDb(file);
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
  }

  id(): string {
    return randomUUID();
  }

  withTx<T>(fn: () => T): T {
    return withTx(this.db, fn);
  }

  integrity(): string | undefined {
    return this.db.quickCheck();
  }

  close(): void {
    this.db.close();
  }
}
