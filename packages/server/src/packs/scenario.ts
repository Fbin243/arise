import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

export const SCENARIO_DIR = "tests";

const Json = z.record(z.unknown());

const ServiceSchema = z.object({ status: z.number().int().default(200), response: z.unknown().default({ ok: true }) }).strict();

const ReplySchema = z.union([z.string(), Json]);

const AgentScriptSchema = z
  .object({
    reply: ReplySchema.optional(),
    replies: z.array(ReplySchema).min(1).optional(),
    match: z
      .array(z.object({ contains: z.string(), reply: ReplySchema }).strict())
      .min(1)
      .optional(),
  })
  .strict()
  .refine(
    (value) => [value.reply, value.replies, value.match].filter((part) => part !== undefined).length === 1,
    "give exactly one of reply, replies or match",
  );

const StartSchema = z
  .object({
    start: z
      .object({
        pipeline: z.string(),
        prompt: z.string().default("scenario"),
        facts: Json.default({}),
        labels: z.record(z.string()).default({}),
      })
      .strict(),
  })
  .strict();
const EmitSchema = z.object({ emit: z.object({ event: z.string(), payload: Json.default({}) }).strict() }).strict();
const WebhookSchema = z
  .object({
    webhook: z
      .object({
        id: z.string(),
        body: z.union([z.string(), Json]),
        headers: z.record(z.string()).default({}),
        sign: z
          .object({ header: z.string(), secret: z.string(), prefix: z.string().default("") })
          .strict()
          .optional(),
        status: z.number().int().optional(),
      })
      .strict(),
  })
  .strict();
const CronSchema = z.object({ cron: z.string() }).strict();
const DecideSchema = z
  .object({ decide: z.object({ quest: z.number().int().min(1), choice: z.string(), note: z.string().optional() }).strict() })
  .strict();

const WatchSchema = z
  .object({
    watch: z.object({ watcher: z.string(), params: z.record(z.string()).default({}), polls: z.number().int().min(1).default(1) }).strict(),
  })
  .strict();

export const ActionSchema = z.union([StartSchema, EmitSchema, WebhookSchema, CronSchema, DecideSchema, WatchSchema]);

const QuestExpectSchema = z
  .object({
    pipeline: z.string(),
    completed: z.boolean().optional(),
    blocked: z.boolean().optional(),
    steps: z.record(z.string()).optional(),
    outputs: z.record(Json).optional(),
    facts: Json.optional(),
    labels: z.record(z.string()).optional(),
  })
  .strict();

const RequestExpectSchema = z
  .object({ method: z.string().optional(), path: z.string().optional(), body: Json.optional(), headers: z.record(z.string()).optional() })
  .strict();
const PromptExpectSchema = z
  .object({ contains: z.array(z.string()).default([]), notContains: z.array(z.string()).default([]), count: z.number().int().optional() })
  .strict();

export const ScenarioSchema = z
  .object({
    description: z.string().default(""),
    env: z.record(z.string()).default({}),
    packConfig: Json.default({}),
    services: z.record(ServiceSchema).default({}),
    agents: z.record(AgentScriptSchema).default({}),
    run: z.array(ActionSchema).min(1),
    expect: z
      .object({
        quests: z.array(QuestExpectSchema).optional(),
        requests: z.record(z.array(RequestExpectSchema)).optional(),
        prompts: z.record(PromptExpectSchema).optional(),
        problems: z.number().int().optional(),
      })
      .strict()
      .default({}),
  })
  .strict();

export type Scenario = z.output<typeof ScenarioSchema>;
export type ScenarioAction = z.output<typeof ActionSchema>;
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
