import { api, problemsOf } from "./api";

interface Verdict {
  ok: boolean;
  problems: readonly string[];
  detail?: string;
  nextRuns?: readonly number[];
}

export interface ValidationResult extends Verdict {
  label: "Saved entry" | "Saved entry (browser)" | "Draft (browser)";
}

export interface EditorValidation {
  inputs: readonly unknown[];
  check: () => ValidationResult | Promise<ValidationResult>;
}

export function draftResult(problems: readonly string[], detail: string): ValidationResult {
  return { label: "Draft (browser)", ok: problems.length === 0, problems, detail };
}

export async function savedEntry(check: () => Promise<Verdict>): Promise<ValidationResult> {
  try {
    return { ...await check(), label: "Saved entry" };
  } catch (error) {
    return { label: "Saved entry", ok: false, problems: problemsOf(error) };
  }
}

export function validateSavedFile(path: string) {
  return savedEntry(async () => {
    const report = await api.validateRegistry({ path });
    return { ok: report.ok, problems: report.problems.map((p) => `${p.path === "" ? "" : `${p.path}: `}${p.message}`) };
  });
}

type EmptyYaml = "document" | "null" | "none";

export async function yamlProblems(text: string, shape: EmptyYaml | "syntax"): Promise<string[]> {
  const { isMap, isScalar, parseDocument } = await import("yaml");
  try {
    const doc = parseDocument(text, { prettyErrors: false });
    if (doc.errors.length > 0) return doc.errors.map((error) => error.message);
    if (shape !== "none" && doc.contents === null) return [];
    if (shape === "null" && isScalar(doc.contents) && doc.contents.value === null) return [];
    if (shape !== "syntax" && !isMap(doc.contents)) return ["YAML must be a mapping"];
    doc.toJS({ maxAliasCount: 100 });
    return [];
  } catch (error) {
    return problemsOf(error);
  }
}

export async function validateYamlDraft(text: string, empty: EmptyYaml): Promise<ValidationResult> {
  return draftResult(await yamlProblems(text, empty), "YAML syntax and mapping checked; server rules were not checked.");
}
