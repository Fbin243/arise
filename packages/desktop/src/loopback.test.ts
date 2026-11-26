import { describe, expect, it } from "bun:test";
import { isLoopbackUrl } from "./loopback.js";

describe("isLoopbackUrl", () => {
  it("accepts http urls on loopback hosts", () => {
    expect(isLoopbackUrl("http://127.0.0.1:4000/login?code=a")).toBe(true);
    expect(isLoopbackUrl("http://localhost:4000/")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:4000/")).toBe(true);
  });

  it("rejects other hosts, schemes and unparsable values", () => {
    expect(isLoopbackUrl("http://example.com/")).toBe(false);
    expect(isLoopbackUrl("https://127.0.0.1/")).toBe(false);
    expect(isLoopbackUrl("http://127.0.0.1.example.com/")).toBe(false);
    expect(isLoopbackUrl("not a url")).toBe(false);
  });
});
