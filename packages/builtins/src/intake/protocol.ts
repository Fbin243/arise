import type { HostRepo, PipelineInfo } from "@arise/sdk";

export type IntakeMode = "interactive" | "autonomous";

export interface Route {
  pipeline: string;
  repo: string;
  title: string;
  prompt: string;
}

export type IntakeReply = { kind: "questions"; body: string } | { kind: "route"; route: Route } | { kind: "invalid"; error: string };

function after(text: string, marker: string): string | undefined {
  const lines = text.split("\n");
  const idx = lines.findIndex((l) => l.trim().toUpperCase().startsWith(marker));
  if (idx < 0) return undefined;
  const first = (lines[idx] ?? "").trim().slice(marker.length).trim();
  return [first, ...lines.slice(idx + 1)].join("\n").trim();
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function jsonOf(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

function routeOf(body: string): IntakeReply {
  const raw = jsonOf(body);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { kind: "invalid", error: "ROUTE must be followed by one JSON object" };
  const r = raw as Record<string, unknown>;
  const route = { pipeline: str(r.pipeline), repo: str(r.repo), title: str(r.title), prompt: str(r.prompt) };
  if (route.pipeline === "") return { kind: "invalid", error: "ROUTE JSON needs a pipeline" };
  if (route.prompt === "") return { kind: "invalid", error: "ROUTE JSON needs a prompt" };
  return { kind: "route", route };
}

export function parseIntakeReply(text: string): IntakeReply {
  const questions = after(text, "QUESTIONS:");
  if (questions !== undefined && questions !== "") return { kind: "questions", body: questions };
  const route = after(text, "ROUTE:");
  if (route === undefined) return { kind: "invalid", error: "reply must start with QUESTIONS: or ROUTE:" };
  return routeOf(route);
}

export function checkRoute(route: Route, pipelines: PipelineInfo[], repos: HostRepo[], self: string): string | null {
  if (route.pipeline === self) return `pipeline ${self} is the intake itself; pick a work pipeline`;
  if (!pipelines.some((p) => p.id === route.pipeline)) return `unknown pipeline ${route.pipeline}`;
  if (route.repo !== "" && !repos.some((r) => r.name === route.repo || r.path === route.repo)) return `unknown repository ${route.repo}`;
  return null;
}

const FORMS = [
  "Reply in exactly one of two forms.",
  'Form 1, when you need decisions from the requester: the first line is "QUESTIONS:" followed by numbered questions ("1. ..."). Under every question list 2 to 4 selectable options on their own lines ("A) ...", "B) ...") and end it with a line "Recommended: <option letter>". Never list a "type your own answer" option; the user interface always adds it.',
  'Form 2, when the request is clear: the first line is "ROUTE:" followed by one JSON object {"pipeline": "<pipeline id>", "repo": "<repository name or empty>", "title": "<short title>", "prompt": "<the complete task for the pipeline, including every agreed decision and assumption>"}.',
].join("\n");

const STYLE: Record<IntakeMode, string> = {
  interactive:
    "A person sent this request. Ask questions only when the goal, the scope or the target is ambiguous or has material trade-offs; otherwise route it.",
  autonomous:
    "An automated source sent this request and nobody is waiting to answer. Route it yourself and state your assumptions in the prompt. Ask questions only when no sensible route exists.",
};

function catalog(pipelines: PipelineInfo[], repos: HostRepo[], self: string, general: string): string {
  const lines = pipelines
    .filter((p) => p.id !== self)
    .map(
      (p) =>
        `- ${p.id}${p.id === general ? " (fallback for general work)" : ""}: ${p.description === "" ? "no description" : p.description}`,
    );
  const repoLines = repos.map((r) => `- ${r.name}: ${r.path}`);
  return `Pipelines:\n${lines.join("\n")}\n\nRepositories:\n${repoLines.length === 0 ? "- none" : repoLines.join("\n")}`;
}

export interface IntakeInput {
  mode: IntakeMode;
  request: string;
  pipelines: PipelineInfo[];
  repos: HostRepo[];
  self: string;
  general: string;
  origin: string;
}

export function intakePrompt(i: IntakeInput): string {
  const rules = [
    "You are the orchestrator. Your only job is to understand the request, clarify it when needed, and choose the pipeline and repository that will do the work. Never do the work yourself.",
    `Pick the pipeline whose description fits best. When no specific pipeline fits, pick ${i.general}. Leave repo empty when the work belongs to no listed repository.`,
    `The request was filed from ${i.origin}; prefer that repository when the request is about its code.`,
    STYLE[i.mode],
    FORMS,
  ];
  return `${rules.join("\n")}\n\n${catalog(i.pipelines, i.repos, i.self, i.general)}\n\nRequest:\n${i.request}`;
}

export function finalizePrompt(): string {
  return "The question budget is used up. Reply now with Form 2 (ROUTE:), stating the assumptions you made in the prompt.";
}

export function retryPrompt(error: string): string {
  return `Your reply was rejected: ${error}. Reply again with Form 1 or Form 2.`;
}
