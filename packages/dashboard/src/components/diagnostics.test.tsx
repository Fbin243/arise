import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { diagnosticText } from "../diagnostic";
import { MessageDetails } from "./MessageDetails";
import { ErrorState, ProblemList, WarningList } from "./EmptyState";
import { LogLine } from "../pages/LogsPage";

const problems = ["router", "ci-fixer", "implementer", "planner", "researcher", "reviewer"].map((name) => `agent ${name} needs a model: set model in config.yaml`);
const message = `6 problems:\n${problems.join("\n")}`;

test("registry warnings retain their summary and one readable item per problem", () => {
  expect(diagnosticText(message)).toMatchObject({ heading: "6 problems:", items: problems });
  const html = renderToStaticMarkup(<MessageDetails message={message} />);
  expect(html.match(/<li>/g)).toHaveLength(6);
  expect(html).toContain("max-h-64");
  expect(html).toContain("overflow-y-auto");
  expect(html).toContain("overscroll-contain");
  expect(diagnosticText("1 problem:\r\n- one")).toMatchObject({ items: ["one"] });
  expect(diagnosticText("6 problems:")).toEqual({ text: "6 problems:" });
});

test("errors, warnings and problem lists stay readable and bounded", () => {
  expect(diagnosticText('{"error":{"code":403}}').text).toContain('\n  "error": {');
  expect(diagnosticText("{broken").text).toBe("{broken");
  for (const node of [<ErrorState message={message} />, <WarningList warnings={[message]} />, <ProblemList problems={[message]} />]) {
    const html = renderToStaticMarkup(node);
    expect(html).toContain("6 problems:");
    expect(html).toContain("overflow-y-auto");
  }
  expect(renderToStaticMarkup(<MessageDetails message="<script>never run</script>" />)).not.toContain("<script>");
  expect(renderToStaticMarkup(<WarningList warnings={[]} />)).toBe("");
  expect(renderToStaticMarkup(<ProblemList problems={[]} />)).toBe("");
});

test("logs retain compact terminal rows without separators or expandable fields", () => {
  const html = renderToStaticMarkup(<LogLine entry={{ ts: 0, level: "warn", msg: message, fields: { path: "/safe", nested: { code: 1 } } }} />);
  expect(html).toContain("flex gap-2 py-0.5");
  expect(html).toContain("whitespace-pre-wrap");
  expect(html).toContain(message);
  expect(html).toContain('{&quot;path&quot;:&quot;/safe&quot;,&quot;nested&quot;:{&quot;code&quot;:1}}');
  expect(html).not.toContain("border-");
  expect(html).not.toContain("<details");
  expect(html).not.toContain("<pre");
  const empty = renderToStaticMarkup(<LogLine entry={{ ts: 0, level: "info", msg: "<script>safe</script>", fields: {} }} />);
  expect(empty).not.toContain("{}");
  expect(empty).not.toContain("<script>");
});
