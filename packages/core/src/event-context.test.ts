import { expect, test } from "bun:test";
import { eventContext } from "./event-context.js";
import { renderDeep, renderString } from "./exec/template.js";
import { parseExpr } from "./expr/expr.js";
import { triggerIfMatches } from "./triggers/match.js";

test("all event sources share payload-relative matches and isolated expression metadata", () => {
  for (const name of ["custom.ready", "hook.demo.ready", "watch.ready"]) {
    const event = {
      id: "e",
      name,
      source: "test",
      key: "k",
      createdAt: 0,
      payload: {
        body: { n: 3 },
        headers: { "x-event": "ready" },
        repo: "project",
        name: "payload-name",
        source: "payload-source",
        key: "payload-key",
      },
    };
    const context = eventContext(event);
    expect(triggerIfMatches('{"body.n":3,"headers.x-event":"ready"}', event)).toBe(true);
    expect(triggerIfMatches('{"n":3}', event)).toBe(false);
    expect(triggerIfMatches('{"payload.body.n":3}', event)).toBe(false);
    expect(triggerIfMatches('{"event.body.n":3}', event)).toBe(false);
    expect(triggerIfMatches("event.body.n == 3 && eventSource == 'test' && eventKey == 'k'", event)).toBe(true);
    expect(
      parseExpr("event.name == 'payload-name' && event.source == 'payload-source' && event.key == 'payload-key'").evaluate(context),
    ).toBe(true);
    expect(renderString("{{ eventName }} {{ eventSource }} {{ eventKey }} {{ event.repo }}", context)).toBe(`${name} test k project`);
    expect(renderDeep("{{ event.body.n }}", context)).toBe(3);
    for (const path of ["n", "payload.body.n", "headers.x-event", "repo", "event.n"]) {
      expect(renderString(`{{ ${path} }}`, context)).toBe(`{{ ${path} }}`);
    }
    for (const expr of ["n == 3", "payload.body.n == 3", "headers.x == 'ready'", "repo == 'project'"]) {
      expect(() => parseExpr(expr)).toThrow("unknown variable");
    }
  }
});
