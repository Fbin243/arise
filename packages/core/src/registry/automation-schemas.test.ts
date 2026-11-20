import { expect, test } from "bun:test";
import { parse } from "yaml";
import { CronSchema, NotifierSchema, WebhookSchema } from "./automation-schemas.js";

const yaml = (text: string): unknown => parse(text);

test("cron jobs default to skipping overlaps and delivering locally", () => {
  const cron = CronSchema.parse(yaml("id: c\nthen: { uses: script, with: { run: a.sh } }"));
  expect(cron).toMatchObject({ concurrency: "skip", catchUp: false, deliver: ["local"], enabled: true, params: [], instances: [] });
  expect(CronSchema.safeParse({ id: "c" }).success).toBe(false);
  expect(CronSchema.safeParse(yaml("id: c\nthen: { uses: x }\nconcurrency: wild")).success).toBe(false);
});

test("webhooks take a list of calls with their own filters", () => {
  const hook = WebhookSchema.parse(
    yaml("id: h\nthen:\n  - { uses: event.emit, with: { event: custom.x }, filter: { a: 1 } }\nverify: { provider: github.hooks }"),
  );
  expect(hook).toMatchObject({ deliverOnly: false, signaturePrefix: "", enabled: true });
  expect(JSON.stringify(hook)).toContain('"uses":"event.emit"');
  expect(JSON.stringify(hook)).toContain('"filter":{"a":1}');
  expect(WebhookSchema.parse({ id: "h", verify: { kind: "hmac-sha256", header: "x-sig" } }).verify).toEqual({
    kind: "hmac-sha256",
    header: "x-sig",
    prefix: "",
  });
});

test("notifiers are scripts with a short default timeout", () => {
  expect(NotifierSchema.parse({ id: "n", run: "n.sh" })).toMatchObject({ timeoutSec: 30, events: [], enabled: true });
});
