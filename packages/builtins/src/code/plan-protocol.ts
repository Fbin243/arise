export type PlanReply = { kind: "research"; asks: string[] } | { kind: "questions"; body: string } | { kind: "plan"; body: string };

function after(text: string, marker: string): string | undefined {
  const lines = text.split("\n");
  const idx = lines.findIndex((l) => l.trim().toUpperCase().startsWith(marker));
  if (idx < 0) return undefined;
  const first = (lines[idx] ?? "").trim().slice(marker.length).trim();
  return [first, ...lines.slice(idx + 1)].join("\n").trim();
}

export function parsePlanReply(text: string): PlanReply {
  const asks = text
    .split("\n")
    .filter((l) => l.startsWith("RESEARCH:"))
    .map((l) => l.slice("RESEARCH:".length).trim());
  if (asks.length > 0) return { kind: "research", asks };
  const questions = after(text, "QUESTIONS:");
  if (questions !== undefined && questions !== "") return { kind: "questions", body: questions };
  return { kind: "plan", body: after(text, "PLAN:") ?? text.trim() };
}

const FORMS = [
  "Reply in exactly one of two forms.",
  'Form 1, when you need user decisions: the first line is "QUESTIONS:" followed by numbered questions ("1. ..."). Under every question list 2 to 4 selectable options on their own lines ("A) ...", "B) ...") and end it with a line "Recommended: <option letter>". Never list a "type your own answer" option; the user interface always adds it.',
  'Form 2, when you are ready: the first line is "PLAN:" followed by a short summary of the agreed decisions and a detailed step-by-step implementation plan.',
  'To request research instead, reply with lines that each start with "RESEARCH:".',
].join("\n");

export function planningPrompt(mode: "grill" | "direct" | "auto", prompt: string): string {
  const style = {
    grill: "Read the code first, then ask at least one round of questions before planning.",
    auto: "Read the code first. Ask questions only when the task is ambiguous or has material trade-offs; otherwise reply with the plan.",
    direct: "Read the code first. Do not ask questions; reply with the plan.",
  }[mode];
  return `Plan this task for the repository in the working directory.\n${style}\n${FORMS}\n\nTask:\n${prompt}`;
}

export function finalizePrompt(): string {
  return `The question budget is used up. Reply now with Form 2 (PLAN:), stating the assumptions you made.`;
}
