import { expect, test } from "bun:test";
import { createConnectionFetch, resolveDaemonConnection } from "./connection.js";

test("daemon connection precedence is explicit URL, environment URL, port, default", () => {
  expect(resolveDaemonConnection()).toEqual({ baseUrl: "http://127.0.0.1:7777", origin: "http://127.0.0.1:7777" });
  expect(resolveDaemonConnection({}, { port: "8123" }).baseUrl).toBe("http://127.0.0.1:8123");
  expect(resolveDaemonConnection({}, { apiUrl: "http://localhost:9000/", port: "invalid" }).baseUrl).toBe("http://localhost:9000");
  expect(resolveDaemonConnection({ baseUrl: "http://[::1]:9111" }, { apiUrl: "invalid" }).baseUrl).toBe("http://[::1]:9111");
});

test("daemon connection rejects ambiguous URLs and invalid ports without echoing input", () => {
  for (const baseUrl of [
    "not a URL",
    "file:///secret",
    "http://secret@localhost",
    "http://localhost/path",
    "http://localhost/?token=secret",
    "http://localhost/#secret",
  ]) {
    expect(() => resolveDaemonConnection({ baseUrl })).toThrow();
    try {
      resolveDaemonConnection({ baseUrl });
    } catch (error) {
      expect(String(error)).not.toContain("secret");
    }
  }
  for (const port of ["", "0", "65536", "-1", "1.1", "secret"]) {
    expect(() => resolveDaemonConnection({}, { port })).toThrow("Invalid daemon port");
  }
});

test("remote trust is explicit and requires HTTPS; loopback lookalikes stay remote", () => {
  for (const baseUrl of [
    "https://example.invalid",
    "http://127.0.0.2",
    "http://localhost.example.invalid",
    "http://127.0.0.1.example.invalid",
  ]) {
    expect(() => resolveDaemonConnection({ baseUrl })).toThrow("explicit trusted configuration");
  }
  expect(() => resolveDaemonConnection({ baseUrl: "http://example.invalid", trustRemote: true })).toThrow("HTTPS");
  expect(resolveDaemonConnection({ baseUrl: "https://example.invalid", trustRemote: true }).baseUrl).toBe("https://example.invalid");
});

test("connection fetch binds credentials to one origin and forbids redirects", async () => {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  let reads = 0;
  const fetcher = createConnectionFetch(
    resolveDaemonConnection(),
    async () => {
      reads += 1;
      return "fixture-private-token";
    },
    async (input, init) => {
      calls.push({ url: String(input), init });
      return Response.json({ ok: true });
    },
  );
  await expect(fetcher("https://example.invalid/api/status")).rejects.toThrow("different daemon origin");
  await expect(fetcher("invalid secret-url")).rejects.toThrow("Invalid daemon request URL");
  await expect(fetcher("http://secret:private@127.0.0.1:7777/api/status")).rejects.toThrow("must not contain credentials");
  expect(reads).toBe(0);
  await fetcher("http://127.0.0.1:7777/api/status", { redirect: "follow", headers: { accept: "application/json" } });
  expect(reads).toBe(1);
  expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer fixture-private-token");
  expect(calls[0]?.init?.redirect).toBe("error");
  await fetcher(new Request("http://127.0.0.1:7777/api/status", { headers: { authorization: "Bearer explicit" } }));
  expect(reads).toBe(1);
  expect(new Headers(calls[1]?.init?.headers).get("authorization")).toBe("Bearer explicit");
});
