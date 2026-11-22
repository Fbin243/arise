import { expect, test } from "bun:test";
import { ApiError, createApiClient, unwrap } from "./api.js";

function fake(status: number, body: unknown, seen: { url: string; init: RequestInit | undefined }[] = []) {
  return (input: Request | string | URL, init?: RequestInit) => {
    seen.push({ url: String(input), init });
    return Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
  };
}

test("the typed client calls the api prefix and unwrap returns the body", async () => {
  const seen: { url: string; init: RequestInit | undefined }[] = [];
  const api = createApiClient("http://x", fake(200, { ok: true, stop: false }, seen));
  expect(await unwrap(api.api.health.$get())).toEqual({ ok: true, stop: false });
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
