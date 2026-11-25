import Ajv, { type ErrorObject } from "ajv";
import { z } from "zod";

function pathOf(error: ErrorObject): string[] {
  const property = error.params["missingProperty"] ?? error.params["additionalProperty"];
  return [
    ...error.instancePath
      .split("/")
      .filter(Boolean)
      .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~")),
    ...(typeof property === "string" ? [property] : []),
  ];
}

function unionErrors(error: ErrorObject, errors: ErrorObject[]): z.ZodIssue[][] {
  if (error.keyword !== "anyOf" && error.keyword !== "oneOf") return [];
  const base = pathOf(error);
  const alternatives = new Map<string, ErrorObject[]>();
  for (const child of errors) {
    if (!child.schemaPath.startsWith(`${error.schemaPath}/`)) continue;
    const key = child.schemaPath.slice(error.schemaPath.length + 1).split("/")[0] ?? "";
    alternatives.set(key, [...(alternatives.get(key) ?? []), child]);
  }
  return [...alternatives.values()].map((alternative) =>
    issuesOf(alternative).map((issue) => ({ ...issue, path: issue.path.slice(base.length) })),
  );
}

function issuesOf(errors: ErrorObject[]): z.ZodIssue[] {
  const unions = errors.filter((error) => error.keyword === "anyOf" || error.keyword === "oneOf");
  return errors.flatMap((error): z.ZodIssue[] => {
    if (unions.some((union) => error !== union && error.schemaPath.startsWith(`${union.schemaPath}/`))) return [];
    const alternatives = unionErrors(error, errors);
    if (alternatives.length > 0) {
      return [
        {
          code: "invalid_union" as const,
          path: pathOf(error),
          message: error.message ?? "invalid value",
          errors: alternatives,
        },
      ];
    }
    return [
      {
        code: "custom",
        path: pathOf(error),
        message: error.message ?? "invalid value",
        params: {
          structural: error.keyword === "additionalProperties",
          expectedType: error.keyword === "type" ? error.params["type"] : undefined,
        },
      },
    ];
  });
}

export function jsonSchema(schema: Record<string, unknown>): z.ZodType<Record<string, unknown>> {
  if (schema["type"] !== "object") throw new Error("action schemas must declare type: object");
  const validate = new Ajv({ allErrors: true }).compile(schema);
  return z.record(z.string(), z.unknown()).superRefine((value, ctx) => {
    if (validate(value)) return;
    for (const issue of issuesOf(validate.errors ?? [])) ctx.addIssue({ ...issue, input: value });
  });
}
