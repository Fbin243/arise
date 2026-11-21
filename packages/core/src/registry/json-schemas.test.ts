import { expect, test } from "bun:test";
import { CORE_ACTIONS } from "../actions/registry.js";
import { CONCEPTS } from "./schemas/kinds.js";
import { conceptSchema, configJsonSchemas, schemaViolations } from "./json-schemas.js";
import { getPath } from "../engine/template.js";

test("emits a JSON Schema for every concept except the notifiers alias", () => {
  const docs = configJsonSchemas({ actions: CORE_ACTIONS });
  expect(Object.keys(docs).sort()).toEqual(CONCEPTS.filter((c) => c !== "notifiers").sort());
  expect(docs["pipelines"]?.["$id"]).toContain("pipelines.schema.json");
});

test("pipeline schema advertises action ids on uses", () => {
  const schema = conceptSchema("pipelines", { actions: CORE_ACTIONS });
  expect(JSON.stringify(schema)).toContain("wait");
  expect(JSON.stringify(schema)).toContain("pipeline.start");
  expect(getPath(schema, "properties.steps.items.properties.uses.not")).toEqual({ const: "wait.resolve" });
  const choices = getPath(schema, "properties.steps.items.allOf");
  expect(Array.isArray(choices)).toBe(true);
  if (!Array.isArray(choices)) return;
  const wait = choices.find((choice) => getPath(choice, "if.properties.uses.const") === "wait");
  expect(getPath(wait, "then.properties.with.properties.triggers.items.properties.then.properties.uses.not")).toBeUndefined();
  expect(getPath(wait, "then.properties.with.properties.triggers.items.properties.then.properties.uses.examples")).toContain(
    "wait.resolve",
  );
});

test("kindOf follows anyOf and items annotations", () => {
  const schema = conceptSchema("triggers", { actions: CORE_ACTIONS, manifests: [{ id: "demo.echo", with: { type: "object" } }] });
  expect(JSON.stringify(schema)).toContain("demo.echo");
  expect(
    schemaViolations("events", {
      type: "object",
      additionalProperties: false,
      properties: { key: { anyOf: [{ type: "string", "x-arise": "template" }] } },
    }),
  ).toEqual([]);
  expect(
    schemaViolations("pipelines", {
      type: "object",
      additionalProperties: false,
      properties: { when: { type: "string" } },
    })[0]?.message,
  ).toContain("must be marked as an expression");
});

test("fitness rejects a schema that is not strict or that marks the wrong field as expr", () => {
  expect(schemaViolations("agents", { type: "object", properties: { model: { type: "string" } } })[0]?.message).toContain("strict");
  expect(
    schemaViolations("triggers", {
      type: "object",
      additionalProperties: false,
      properties: { schedule: { type: "string", "x-arise": "expr" } },
    })[0]?.message,
  ).toContain("only if and when");
});

test("pipeline schema describes map and on.cancel and keeps pipeline.call out of event-driven then blocks", () => {
  const schema = conceptSchema("pipelines", { actions: CORE_ACTIONS });
  expect(getPath(schema, "properties.steps.items.properties.map.properties.over.x-arise")).toBe("ref");
  expect(getPath(schema, "properties.steps.items.properties.map.properties.maxParallel.maximum")).toBe(64);
  expect(getPath(schema, "properties.steps.items.properties.map.additionalProperties")).toBe(false);
  expect(Object.keys(getPath(schema, "properties.on.properties.cancel.items.properties") as object)).toEqual([
    "id",
    "uses",
    "with",
    "timeout",
  ]);
  expect(getPath(schema, "properties.steps.items.properties.onlyOnLoop")).toBeUndefined();
  expect(getPath(schema, "properties.steps.items.properties.uses.examples")).toContain("pipeline.call");
  const wait = (getPath(schema, "properties.steps.items.allOf") as unknown[]).find(
    (choice) => getPath(choice, "if.properties.uses.const") === "wait",
  );
  expect(getPath(wait, "then.properties.with.properties.triggers.items.properties.then.properties.uses.examples")).not.toContain(
    "pipeline.call",
  );
  expect(JSON.stringify(conceptSchema("triggers", { actions: CORE_ACTIONS }))).not.toContain("pipeline.call");
});
