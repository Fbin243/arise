import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "../app/test-support.js";

const RAW = "on: [afterAgent]\nrun: scripts/g.py\ndescription: checks output\n";

async function call(
  app: { request: (path: string, init?: RequestInit) => Response | Promise<Response> },
  method: string,
  path: string,
  body?: unknown,
) {
  const res = await app.request(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

test("saves, lists, toggles, tests and deletes a user guardrail", async () => {
  const { engine, app, home } = setup({ script: () => ({ stdout: '{"decision":"block","reason":"no"}' }) });
  try {
    const put = await call(app, "PUT", "/guardrails/g?scope=user", { raw: RAW });
    expect(put.status).toBe(200);
    expect(existsSync(join(home, "guardrails", "g.yaml"))).toBe(true);
    const list = await call(app, "GET", "/guardrails");
    const items = list.data["items"] as { id: string; origin: string; enabled: boolean; on: string[] }[];
    expect(items.find((item) => item.id === "g")).toMatchObject({ origin: "user", enabled: true, on: ["afterAgent"] });
    const got = await call(app, "GET", "/guardrails/g");
    expect(got.data["raw"]).toBe(RAW);
    const tried = await call(app, "POST", "/guardrails/g/test", { point: "afterAgent" });
    expect(tried.data).toMatchObject({ ok: true, applies: true, decision: { decision: "block", reason: "no" } });
    const off = await call(app, "POST", "/guardrails/g/test", { point: "beforeStep" });
    expect(off.data["applies"]).toBe(false);
    expect((await call(app, "POST", "/guardrails/g/test", { point: "nope" })).status).toBe(400);
    expect((await call(app, "PATCH", "/guardrails/g?scope=user", { enabled: false })).status).toBe(200);
    expect(readFileSync(join(home, "guardrails", "g.yaml"), "utf8")).toContain("enabled: false");
    expect((await call(app, "DELETE", "/guardrails/g?scope=user")).status).toBe(200);
    expect(existsSync(join(home, "guardrails", "g.yaml"))).toBe(false);
    expect((await call(app, "GET", "/guardrails/g")).status).toBe(404);
    expect((await call(app, "DELETE", "/guardrails/g?scope=user")).status).toBe(404);
  } finally {
    engine.close();
  }
});

test("rejects invalid documents, bad ids and pack ids, and reports broken files as problems", async () => {
  const { engine, app, home } = setup({ script: () => ({ stdout: "plain" }) });
  try {
    const bad = await call(app, "PUT", "/guardrails/g?scope=user", { raw: "on: []\nrun: x.py\n" });
    expect(bad.status).toBe(422);
    expect((bad.data["problems"] as string[]).length).toBeGreaterThan(0);
    expect((await call(app, "PUT", "/guardrails/..bad?scope=user", { raw: RAW })).status).toBe(400);
    expect((await call(app, "PUT", "/guardrails/acme%2Fone%3Ag?scope=user", { raw: RAW })).status).toBe(409);
    expect((await call(app, "PUT", "/guardrails/g?scope=user", {})).status).toBe(400);
    mkdirSync(join(home, "guardrails"), { recursive: true });
    writeFileSync(join(home, "guardrails", "broken.yaml"), "on: [\n");
    writeFileSync(join(home, "guardrails", "plain.yaml"), RAW);
    const list = (await call(app, "GET", "/guardrails")).data["items"] as { id: string; problems: string[] }[];
    expect(list.find((item) => item.id === "broken")?.problems.length).toBeGreaterThan(0);
    const out = await call(app, "POST", "/guardrails/plain/test", {});
    expect(out.data).toMatchObject({ ok: false });
    const value = await call(app, "PUT", "/guardrails/v?scope=user", { value: { on: ["beforeStep"], run: "scripts/v.py" } });
    expect(value.status).toBe(200);
  } finally {
    engine.close();
  }
});
