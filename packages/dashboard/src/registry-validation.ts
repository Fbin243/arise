import { type QueryClient, queryOptions, replaceEqualDeep } from "@tanstack/react-query";
import { api, type EntryDetail, type RegistryKind, type Scope } from "./api";
import {
  draftResult,
  type EditorValidation,
  savedEntry,
  validateSavedFile,
  validateYamlDraft,
  type ValidationResult,
  yamlProblems,
} from "./editor-validation";
import { asString, type Json } from "./json";

export function pipelineGraphQuery(entry: EntryDetail, repo: string | null) {
  return queryOptions({
    queryKey: ["registry", "test", "pipelines", entry.id, repo, entry.path],
    queryFn: () => api.testPipeline(entry.id, repo),
  });
}

function checkSaved(kind: RegistryKind, entry: EntryDetail, repo: string | null, client: QueryClient) {
  switch (kind) {
    case "pipelines":
      return savedEntry(() => client.fetchQuery({ ...pipelineGraphQuery(entry, repo), staleTime: 0 }));
    case "cron":
      return savedEntry(() => api.testCron(entry.id, repo));
    case "webhooks":
      return savedEntry(() => api.validateWebhook(entry.id, repo));
    case "channels":
      return savedEntry(() => api.testChannel(entry.id, repo, false));
    case "skills":
      return savedEntry(async () => {
        const skill = await api.testSkill(entry.id, repo);
        const problems = skill.ok ? skill.problems : [...skill.problems, "Skill body is empty"];
        return { ok: skill.ok && problems.length === 0, problems, detail: `Skill body: ${String(skill.bodyChars)} characters.` };
      });
    default:
      return validateSavedFile(entry.path);
  }
}

interface RegistryDraft {
  id: string;
  mode: "form" | "raw";
  value: Json;
  raw: string;
  jsonEdits: ReadonlyMap<string, string | null>;
}

interface ValidationOptions {
  kind: RegistryKind;
  entry: EntryDetail | null;
  scope: Scope;
  draft: RegistryDraft;
  sourceRaw: string;
  sourceValue: Json;
  client: QueryClient;
}

async function skillDraft(draft: RegistryDraft) {
  if (draft.mode === "form") return asString(draft.value["body"]).trim() === "" ? ["Skill body is empty"] : [];
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(draft.raw);
  const problems = frontmatter === null ? [] : await yamlProblems(frontmatter[1] ?? "", "syntax");
  const body = frontmatter === null ? draft.raw : frontmatter[2] ?? "";
  if (body.trim() === "") problems.push("Skill body is empty");
  return problems;
}

function formProblems(draft: RegistryDraft): string[] {
  return [...draft.jsonEdits].flatMap(([field, error]) => error === null ? [] : [`${field}: ${error}`]);
}

function matchesSaved({ kind, draft, sourceRaw, sourceValue }: ValidationOptions): boolean {
  if (draft.mode === "form") return draft.jsonEdits.size === 0 && replaceEqualDeep(sourceValue, draft.value) === sourceValue;
  if (kind === "agents" && draft.value["system"] !== sourceValue["system"]) return false;
  return draft.raw === sourceRaw;
}

async function checkDraft({ kind, draft }: ValidationOptions) {
  const problems = draft.mode === "form" ? formProblems(draft) : [];
  if (draft.id === "") problems.push("Enter an id");
  if (kind === "skills") {
    problems.push(...await skillDraft(draft));
    return draftResult(problems, "Required input and skill body checked; server rules were not checked.");
  }
  if (draft.mode === "form") return draftResult(problems, "Required input and JSON field syntax checked; server rules were not checked.");
  if (problems.length > 0) return draftResult(problems, "");
  return validateYamlDraft(draft.raw, "null");
}

function checkRegistry(options: ValidationOptions): Promise<ValidationResult> | ValidationResult {
  const { kind, entry, scope, client, draft } = options;
  if (entry === null || !matchesSaved(options)) return checkDraft(options);
  if (kind !== "agents" || entry.path !== "config.yaml") return checkSaved(kind, entry, scope.repo, client);
  const problems = draft.id === "" ? ["Enter an id"] : [];
  return {
    label: "Saved entry (browser)",
    ok: problems.length === 0,
    problems,
    detail: "No standalone agent file. Only the id was checked; server rules were not checked.",
  };
}

export function registryValidation(options: ValidationOptions): EditorValidation {
  const { kind, entry, scope, draft } = options;
  return {
    inputs: [kind, entry, scope.scope, scope.repo, draft.id, draft.mode, draft.value, draft.raw, draft.jsonEdits],
    check: () => checkRegistry(options),
  };
}
