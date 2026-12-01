import { expect, test } from "bun:test";
import { ApiError, createApiClient, unwrap } from "./api.js";

test("native bounded-read error codes and completeness survive the client boundary", async () => {
  const api = createApiClient(
    "http://localhost",
    fake(409, { error: "ambiguous", code: "QUEST_AMBIGUOUS", matches: ["one", "two"], truncated: true, completeness: "unknown" }),
  );
  const failure: unknown = await unwrap(api.api.health.$get()).catch((error: unknown) => error);
  expect(failure).toMatchObject({ code: "QUEST_AMBIGUOUS", status: 409 });
  expect(JSON.stringify(failure)).toContain('"matches":["one","two"]');
  expect(JSON.stringify(failure)).toContain('"completeness":"unknown"');
});

function fake(status: number, body: unknown, seen: { url: string; init: RequestInit | undefined }[] = []) {
  return (input: Request | string | URL, init?: RequestInit) => {
    seen.push({ url: String(input), init });
    return Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
  };
}

test("the typed client calls the api prefix and unwrap returns the body", async () => {
  const seen: { url: string; init: RequestInit | undefined }[] = [];
  const api = createApiClient("http://x", fake(200, { ok: true }, seen));
  expect(await unwrap(api.api.health.$get())).toEqual({ ok: true });
  expect(seen[0]?.url).toBe("http://x/api/health");
});

test("unwrap turns an error body into an ApiError with problems", async () => {
  const api = createApiClient("http://x", fake(422, { error: "validation failed", problems: ["a", 3, "b"] }));
  const failure = await unwrap(api.api.health.$get()).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(failure).toBeInstanceOf(ApiError);
  expect(failure).toMatchObject({ message: "validation failed", status: 422, problems: ["a", "b"] });
});

test("unwrap reports a bare status when the body is not an error object", async () => {
  const api = createApiClient("http://x", fake(500, "boom"));
  await expect(unwrap(api.api.health.$get())).rejects.toThrow("HTTP 500");
  const empty = createApiClient("http://x", fake(404, { error: "not found" }));
  await expect(unwrap(empty.api.health.$get())).rejects.toMatchObject({ status: 404, problems: [] });
});

test.each([
  [401, "unauthorized"],
  [403, "forbidden"],
  [409, "conflict"],
  [422, "validation_failed"],
  [501, "not_implemented"],
  [503, "http_error"],
])("HTTP %i errors have stable JSON codes", async (status, code) => {
  const api = createApiClient("http://fixture.invalid", fake(status, { error: "request refused" }));
  const failure = await unwrap(api.api.health.$get()).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ApiError);
  expect(JSON.parse(JSON.stringify(failure))).toEqual({
    error: { code, httpStatus: status, message: "request refused", problems: [] },
  });
});

test("confirmation conflicts retain details even without an error string", async () => {
  const api = createApiClient("http://fixture.invalid", fake(409, { needsConfirm: true, reasons: ["uncommitted changes", 4] }));
  const failure = await unwrap(api.api.health.$get()).catch((error: unknown) => error);
  expect(failure).toMatchObject({
    message: "HTTP 409",
    needsConfirm: true,
    reasons: ["uncommitted changes"],
    details: { needsConfirm: true, reasons: ["uncommitted changes"] },
  });
  expect(JSON.parse(JSON.stringify(failure))).toMatchObject({
    error: { code: "conflict", httpStatus: 409, needsConfirm: true, reasons: ["uncommitted changes"] },
  });
});

test("structured validation issues and routing suggestions survive serialization", async () => {
  const issue = { file: "config.yaml", line: 7, col: 3, path: ["steps", 0], code: "invalid_type", message: "expected string" };
  const api = createApiClient(
    "http://fixture.invalid",
    fake(422, { error: "invalid request", problems: ["missing route", issue], issues: [issue], suggestions: ["set pipeline"] }),
  );
  const failure = await unwrap(api.api.health.$get()).catch((error: unknown) => error);
  expect(failure).toMatchObject({
    problems: ["missing route"],
    details: { problems: ["missing route", issue], issues: [issue], suggestions: ["set pipeline"] },
  });
  expect(JSON.parse(JSON.stringify(failure))).toMatchObject({ error: { problems: ["missing route", issue], issues: [issue] } });
});

test.each([null, [], 3, false, { error: 4 }, { needsConfirm: "true", reasons: "no", problems: {} }])(
  "malformed error payload %j has safe fallback details",
  async (body) => {
    const api = createApiClient("http://fixture.invalid", fake(422, body));
    await expect(unwrap(api.api.health.$get())).rejects.toMatchObject({ message: "HTTP 422", problems: [], details: { problems: [] } });
  },
);

test("malformed JSON and rejected body reads do not mask HTTP status", async () => {
  const api = createApiClient("http://fixture.invalid", fake(401, "{broken"));
  await expect(unwrap(api.api.health.$get())).rejects.toMatchObject({ status: 401, message: "HTTP 401" });
  await expect(unwrap({ ok: false, status: 403, json: () => Promise.reject(new Error("body unavailable")) })).rejects.toMatchObject({
    status: 403,
    message: "HTTP 403",
  });
});

test("ApiError keeps its three argument constructor and redacts direct construction", () => {
  const error = new ApiError("Bearer fixture-credential", 403, ["password=fixture-password"]);
  expect(error).toBeInstanceOf(Error);
  expect(error.name).toBe("ApiError");
  expect(error.status).toBe(403);
  expect(error.problems).toEqual(["password=[REDACTED]"]);
  expect(error.message).toBe("Bearer [REDACTED]");
  expect(JSON.stringify(error)).not.toContain("fixture-credential");
});

test("credentials are redacted in every retained error field and message", async () => {
  const api = createApiClient(
    "http://fixture.invalid",
    fake(422, {
      error: "rejected fixture-secret and Bearer fixture-bearer",
      needsConfirm: false,
      reasons: ["api_key=fixture-key"],
      problems: [{ message: "bad fixture-secret", input: { clientSecret: "fixture-secret", authorization: "Bearer fixture-bearer" } }],
      suggestions: { token: "fixture-token", url: "https://fixture-user:fixture-pass@example.invalid/?token=fixture-query" },
    }),
  );
  const failure = await unwrap(api.api.health.$get()).catch((error: unknown) => error);
  const json = JSON.stringify(failure);
  for (const secret of ["fixture-secret", "fixture-bearer", "fixture-key", "fixture-token", "fixture-pass", "fixture-query"]) {
    expect(json).not.toContain(secret);
  }
  expect(json).toContain("[REDACTED]");
  expect(failure).toMatchObject({ needsConfirm: false });
});

test("transport failures propagate without inventing an HTTP error", async () => {
  const failure = new Error("connection unavailable");
  const api = createApiClient("http://fixture.invalid", () => Promise.reject(failure));
  await expect(unwrap(api.api.health.$get())).rejects.toBe(failure);
});
