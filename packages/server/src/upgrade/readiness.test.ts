import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { SCHEMA_INDEX, Store } from "@arise/core";
import { setup } from "../app/test-support.js";
import { createIdentity } from "./identity.js";
import { buildReadiness, registryProblems } from "./readiness.js";
import { proofOf } from "./worker-types.js";

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

const installation = {
  kind: "source",
  applyMechanism: "manual",
  canApply: false,
  reason: "source-checkout",
  destination: null,
  manual: null,
} as const;

test("readiness reports phase, build, schema, integrity and proof for the booted operation", () => {
  const ctx = setup();
  closers.push(() => ctx.engine.close());
  const dbPath = join(ctx.dir, "arise.db");
  new Store(dbPath).close();
  const identity = createIdentity("hash", installation, "boot-9");
  ctx.engine.maintenance.holdAtBoot("op1");
  const report = buildReadiness({
    engine: ctx.engine,
    gate: ctx.engine.maintenance,
    identity,
    boot: { operation: "op1", nonce: "nonce-secret" },
    dbPath,
    assetsOk: () => true,
  });
  expect(report).toMatchObject({
    phase: "maintenance",
    operation: "op1",
    proof: proofOf("nonce-secret", "boot-9"),
    bootId: "boot-9",
    schemaIndex: SCHEMA_INDEX,
    integrity: "ok",
    assetsOk: true,
  });
  expect(JSON.stringify(report)).not.toContain("nonce-secret");
});

test("a normal boot has no proof and an unreadable database is reported, not thrown", () => {
  const ctx = setup();
  closers.push(() => ctx.engine.close());
  const identity = createIdentity("hash", installation, "b");
  const report = buildReadiness({
    engine: ctx.engine,
    gate: ctx.engine.maintenance,
    identity,
    boot: undefined,
    dbPath: join(ctx.dir, "missing.db"),
    assetsOk: () => false,
  });
  expect(report).toMatchObject({ phase: "running", operation: null, proof: null, schemaIndex: 0, assetsOk: false });
  expect(report.integrity).not.toBe("ok");
});

test("registry problems are deduplicated and sorted", () => {
  const ctx = setup();
  closers.push(() => ctx.engine.close());
  ctx.engine.config.baseProblems = ["b problem", "a problem", "b problem"];
  expect(registryProblems(ctx.engine)).toEqual(["a problem", "b problem"]);
});
