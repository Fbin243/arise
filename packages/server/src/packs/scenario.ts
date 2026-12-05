import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

export const SCENARIO_DIR = "tests";

const Json = z.record(z.string(), z.unknown());

const ServiceSchema = z.strictObject({ status: z.number().int().default(200), response: z.unknown().default({ ok: true }) });

const ReplySchema = z.union([z.string(), Json]);

const AgentScriptSchema = z
  .strictObject({
    reply: ReplySchema.optional(),
    replies: z.array(ReplySchema).min(1).optional(),
    match: z
      .array(z.strictObject({ contains: z.string(), reply: ReplySchema }))
      .min(1)
      .optional(),
  })
  .refine(
    (value) => [value.reply, value.replies, value.match].filter((part) => part !== undefined).length === 1,
    "give exactly one of reply, replies or match",
  );

const StartSchema = z.strictObject({
  start: z.strictObject({
    pipeline: z.string(),
    prompt: z.string().default("scenario"),
    facts: Json.default({}),
    labels: z.record(z.string(), z.string()).default({}),
  }),
});
const EmitSchema = z.strictObject({ emit: z.strictObject({ event: z.string(), payload: Json.default({}) }) });
const WebhookSchema = z.strictObject({
  webhook: z.strictObject({
    id: z.string(),
    body: z.union([z.string(), Json]),
    headers: z.record(z.string(), z.string()).default({}),
    sign: z.strictObject({ header: z.string(), secret: z.string(), prefix: z.string().default("") }).optional(),
    status: z.number().int().optional(),
  }),
});
const CronSchema = z.strictObject({ cron: z.string() });
const DecideSchema = z.strictObject({
  decide: z.strictObject({ quest: z.number().int().min(1), choice: z.string(), note: z.string().optional() }),
});

const WatchSchema = z.strictObject({
  watch: z.strictObject({
    watcher: z.string(),
    params: z.record(z.string(), z.string()).default({}),
    polls: z.number().int().min(1).default(1),
  }),
});

const QuestExpectSchema = z.strictObject({
  pipeline: z.string(),
  completed: z.boolean().optional(),
  blocked: z.boolean().optional(),
  steps: z.record(z.string(), z.string()).optional(),
  outputs: z.record(z.string(), Json).optional(),
  facts: Json.optional(),
  labels: z.record(z.string(), z.string()).optional(),
});

const RequestExpectSchema = z.strictObject({
  method: z.string().optional(),
  path: z.string().optional(),
  body: Json.optional(),
  headers: z.record(z.string(), z.string()).optional(),
});
const PromptExpectSchema = z.strictObject({
  contains: z.array(z.string()).default([]),
  notContains: z.array(z.string()).default([]),
  count: z.number().int().optional(),
});

const stateExpectFields = {
  quests: z.array(QuestExpectSchema).optional(),
  requests: z.record(z.string(), z.array(RequestExpectSchema)).optional(),
};
const CheckpointSchema = z.strictObject({
  checkpoint: z
    .strictObject(stateExpectFields)
    .refine(({ quests, requests }) => quests !== undefined || requests !== undefined, "give quests, requests or both"),
});

const ActionSchema = z.union([StartSchema, EmitSchema, WebhookSchema, CronSchema, DecideSchema, WatchSchema]);
const RunEntrySchema = z.union([...ActionSchema.options, CheckpointSchema]);

export const ScenarioSchema = z.strictObject({
  description: z.string().default(""),
  env: z.record(z.string(), z.string()).default({}),
  packConfig: Json.default({}),
  services: z.record(z.string(), ServiceSchema).default({}),
  agents: z.record(z.string(), AgentScriptSchema).default({}),
  run: z.array(RunEntrySchema).min(1),
  expect: z
    .strictObject({
      ...stateExpectFields,
      prompts: z.record(z.string(), PromptExpectSchema).optional(),
      problems: z.number().int().optional(),
    })
    .default({}),
});

export type Scenario = z.output<typeof ScenarioSchema>;
export type ScenarioAction = z.output<typeof ActionSchema>;
export type StateExpect = z.output<typeof CheckpointSchema>["checkpoint"];
export type QuestExpect = z.output<typeof QuestExpectSchema>;
export type RequestExpect = z.output<typeof RequestExpectSchema>;

export interface ScenarioFile {
  name: string;
  path: string;
  scenario: Scenario | undefined;
  problems: string[];
}

export function scenarioFiles(dir: string): ScenarioFile[] {
  const root = join(dir, SCENARIO_DIR);
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => {
      const path = join(root, name);
      try {
        const parsed = ScenarioSchema.safeParse(parse(readFileSync(path, "utf8")));
        if (parsed.success) return { name, path, scenario: parsed.data, problems: [] };
        return {
          name,
          path,
          scenario: undefined,
          problems: parsed.error.issues.map((issue) => `${SCENARIO_DIR}/${name}: ${issue.path.join(".")}: ${issue.message}`),
        };
      } catch (error) {
        return {
          name,
          path,
          scenario: undefined,
          problems: [`${SCENARIO_DIR}/${name}: ${error instanceof Error ? error.message : String(error)}`],
        };
      }
    });
}
