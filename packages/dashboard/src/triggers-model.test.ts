import { expect, test } from "bun:test";
import type { CompiledTrigger } from "./api";
import { derivedText, editTarget, filterDerived, isDerived, thenUses } from "./triggers-model";

function row(id: string, origin: CompiledTrigger["origin"], owner: string | null, action: CompiledTrigger["action"]): CompiledTrigger {
  return {
    id,
    source: origin,
    origin,
    owner,
    when: [`${origin}.${owner ?? "x"}`],
    ifExpr: null,
    filterScript: null,
    dedupeKey: null,
    debounceMs: null,
    maxWaitMs: null,
    rateLimit: null,
    concurrency: null,
    action,
  };
}

test("names the action of single, list and stage triggers", () => {
  expect(thenUses({ uses: "pipeline.start" })).toBe("pipeline.start");
  expect(thenUses([{ uses: "a" }, { uses: "b" }, {}])).toBe("a, b");
  expect(thenUses({ stage: "webhook" })).toBe("webhook");
  expect(thenUses(undefined)).toBe("");
});

test("separates generated triggers and links them to their owner page", () => {
  const cron = row("cron:nightly", "cron", "nightly", { uses: "pipeline.start" });
  const watcher = row("watcher:ci", "watcher", "ci", {});
  expect(isDerived(cron)).toBe(true);
  expect(isDerived(row("mine", "managed", null, {}))).toBe(false);
  expect(editTarget(cron)).toEqual({ tab: "cron", id: "nightly", label: "Cron › nightly" });
  expect(editTarget(row("webhook:gh", "webhook", "gh", {}))).toEqual({ tab: "webhooks", id: "gh", label: "Webhooks › gh" });
  expect(editTarget(watcher)?.tab).toBe("cron");
  expect(editTarget(row("o", "other", null, {}))).toBeNull();
});

test("filters by origin and terms without serializing the action options", () => {
  const secret = row("webhook:gh", "webhook", "gh", { uses: "agent", with: { token: "SECRET-VALUE" } });
  const rows = [row("cron:a", "cron", "a", { uses: "pipeline.start" }), secret];
  expect(filterDerived(rows, "", "all")).toHaveLength(2);
  expect(filterDerived(rows, "", "cron").map((r) => r.id)).toEqual(["cron:a"]);
  expect(filterDerived(rows, "pipeline missing", "all")).toHaveLength(0);
  expect(filterDerived(rows, "pipeline.start", "all")).toHaveLength(1);
  expect(filterDerived(rows, "secret-value", "all")).toHaveLength(0);
  expect(derivedText(secret)).toBe(derivedText(secret));
});
