import type { PipelineInfo } from "@arise/sdk";

export type RouterMode = "interactive" | "autonomous";

export interface Route {
  pipeline: string;
  title: string;
  prompt: string;
  confidence: number;
}

export type RouterReply = { kind: "questions"; body: string } | { kind: "route"; route: Route } | { kind: "invalid"; error: string };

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

function routeOf(body: string): RouterReply {
  const raw = jsonOf(body);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { kind: "invalid", error: "ROUTE must be followed by one JSON object" };
  const r = raw as Record<string, unknown>;
  const confidence = r["confidence"];
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1)
    return { kind: "invalid", error: "ROUTE JSON needs confidence between 0 and 1" };
  const route = { pipeline: str(r["pipeline"]), title: str(r["title"]), prompt: str(r["prompt"]), confidence };
  if (route.pipeline === "") return { kind: "invalid", error: "ROUTE JSON needs a pipeline" };
  if (route.prompt === "") return { kind: "invalid", error: "ROUTE JSON needs a prompt" };
  return { kind: "route", route };
}

export function parseRouterReply(text: string): RouterReply {
  const questions = after(text, "QUESTIONS:");
  if (questions !== undefined && questions !== "") return { kind: "questions", body: questions };
  const route = after(text, "ROUTE:");
  if (route === undefined) return { kind: "invalid", error: "reply must start with QUESTIONS: or ROUTE:" };
  return routeOf(route);
}

export function checkRoute(route: Route, pipelines: PipelineInfo[], self: string): string | null {
  if (route.pipeline === self) return `pipeline ${self} is the router itself; pick a work pipeline`;
  if (!pipelines.some((p) => p.id === route.pipeline)) return `unknown pipeline ${route.pipeline}`;
  return null;
}

const FORMS = [
  "Reply in exactly one of two forms.",
  'Form 1, when you need decisions from the requester: the first line is "QUESTIONS:" followed by numbered questions ("1. ..."). Under every question list 2 to 4 selectable options on their own lines ("A) ...", "B) ...") and end it with a line "Recommended: <option letter>". Never list a "type your own answer" option; the user interface always adds it.',
  'Form 2, when the request is clear: the first line is "ROUTE:" followed by one JSON object {"pipeline": "<pipeline id>", "title": "<short title>", "prompt": "<the complete task for the pipeline, including every agreed decision and assumption>", "confidence": <number between 0 and 1>}.',
].join("\n");

const STYLE: Record<RouterMode, string> = {
  interactive:
    "A person sent this request. Ask questions only when the goal, the scope or the target is ambiguous or has material trade-offs; otherwise route it.",
  autonomous:
    "An automated source sent this request and nobody is waiting to answer. Route it yourself and state your assumptions in the prompt. Ask questions only when no sensible route exists.",
};

function catalog(pipelines: PipelineInfo[], self: string): string {
  const lines = pipelines.filter((p) => p.id !== self).map((p) => `- ${p.id}: ${p.description === "" ? "no description" : p.description}`);
  return `Pipelines:\n${lines.join("\n")}`;
}

export interface RouterInput {
  mode: RouterMode;
  request: string;
  pipelines: PipelineInfo[];
  self: string;
}

export function routerPrompt(i: RouterInput): string {
  const rules = [
    "You are the router. Your only job is to understand the request, clarify it when needed, and choose the pipeline that will do the work. Never do the work yourself and never choose a repository: the chosen pipeline decides that.",
    "Choose only from the listed pipelines. Ask the requester when the request is ambiguous about which pipeline fits. Report your confidence honestly.",
    STYLE[i.mode],
    FORMS,
  ];
  return `${rules.join("\n")}\n\n${catalog(i.pipelines, i.self)}\n\nRequest:\n${i.request}`;
}

export function retryPrompt(error: string): string {
  return `Your reply was rejected: ${error}. Reply again with Form 1 or Form 2.`;
}
