import { expect, test } from "bun:test";
import { errorDetails, redactDiagnostics } from "./error-details.js";

test("bounded diagnostics preserve validated markers and reject malformed native codes", () => {
  expect(
    errorDetails({
      error: "bounded read unavailable",
      code: "transcript_page_unsupported",
      actionNeeded: "Continue privately; token=fixture-value",
      matches: ["exact-id", 9],
      truncated: true,
      completeness: "more",
    }).details,
  ).toEqual({
    code: "transcript_page_unsupported",
    actionNeeded: "Continue privately; token=[REDACTED]",
    matches: ["exact-id"],
    truncated: true,
    completeness: "more",
  });
  expect(errorDetails({ code: "https://unsafe.invalid", completeness: "false", matches: null }).details).toEqual({});
  expect(errorDetails({ code: 1, truncated: "yes", actionNeeded: null, completeness: "complete" }).details).toEqual({
    completeness: "complete",
  });
});

test("diagnostic payloads redact login URLs and credential fields without discarding unrelated log data", () => {
  const data = {
    entries: [
      { message: "dashboard one-time login", url: "http://localhost:7777/auth?token=fixture-login-value", level: "info" },
      { token: "private-fixture-value", message: "reflected private-fixture-value", code: 501 },
    ],
  };
  const safe = redactDiagnostics(data);
  expect(JSON.stringify(safe)).not.toContain("fixture-login-value");
  expect(JSON.stringify(safe)).not.toContain("private-fixture-value");
  expect(safe).toMatchObject({ entries: [{ level: "info" }, { code: 501 }] });
});

test("unsupported values become safe JSON primitives without losing validation fields", () => {
  const result = errorDetails({
    error: "validation failed",
    problems: [{ code: "invalid_type", path: ["steps", 1], expected: "string", received: undefined, actual: Number.NaN }],
    issues: [null, true, 3, () => 1],
    suggestions: { nested: [Number.POSITIVE_INFINITY, { ok: false }] },
  });
  expect(result.details).toEqual({
    problems: [{ code: "invalid_type", path: ["steps", 1], expected: "string", received: null, actual: null }],
    issues: [null, true, 3, null],
    suggestions: { nested: [null, { ok: false }] },
  });
  expect(JSON.parse(JSON.stringify(result))).toEqual(result);
});

test("invalid optional fields are omitted and false confirmation is preserved", () => {
  expect(errorDetails({ error: false, reasons: 4, issues: {}, needsConfirm: false })).toEqual({ details: { needsConfirm: false } });
  expect(errorDetails({ error: "" })).toEqual({ message: "", details: {} });
  expect(errorDetails(undefined)).toEqual({ details: {} });
});

test("deep and circular diagnostic objects are bounded", () => {
  const cyclic: { nested?: object } = {};
  cyclic.nested = cyclic;
  const result = errorDetails({ suggestions: cyclic });
  expect(JSON.stringify(result)).toContain("[TRUNCATED]");
  expect(JSON.stringify(result).length).toBeLessThan(500);
});

test("redaction covers credential patterns, sensitive field names and reflected values", () => {
  const result = errorDetails({
    error: "fixture-pass fixture-cookie fixture-private",
    problems: [
      "Basic Zml4dHVyZTpwYXNz",
      "password='fixture quoted password'",
      'secret="fixture quoted secret"',
      "sk-fixture123456789",
      "ghp_fixture123456789",
    ],
    suggestions: {
      password: "fixture-pass",
      cookie: "fixture-cookie",
      private_key: "fixture-private",
      "fixture-pass": "also reflected",
    },
  });
  const json = JSON.stringify(result);
  for (const secret of ["fixture-pass", "fixture-cookie", "fixture-private", "Zml4dHVyZTpwYXNz", "fixture quoted", "fixture123456789"]) {
    expect(json).not.toContain(secret);
  }
  expect(result.message).toBe("[REDACTED] [REDACTED] [REDACTED]");
});
