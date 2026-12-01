import { expect, it } from "bun:test";
import { setup } from "./test-fixture.js";

it.each([
  ["list", { repo: "r" }, "GET", "/packs", undefined],
  ["get", { id: "owner/name", repo: "r" }, "GET", "/packs/owner/name", undefined],
  ["outdated", { scope: "user" }, "GET", "/packs/outdated", undefined],
  ["verify", { scope: "project", repo: "r" }, "GET", "/packs/verify", undefined],
  ["search", { q: "search", indexes: ["index-a", "index-b"], github: false }, "GET", "/packs/search", undefined],
  ["inspect", { source: "owner/name", scope: "user" }, "POST", "/packs/inspect", { source: "owner/name", scope: "user" }],
  ["update_review", { id: "owner/name", scope: "user" }, "POST", "/packs/update", { id: "owner/name", scope: "user" }],
  ["restore_review", { scope: "project", repo: "r" }, "POST", "/packs/restore", { scope: "project", repo: "r" }],
  [
    "install",
    { token: "review-token", confirm: "content-hash" },
    "POST",
    "/packs/install",
    { token: "review-token", confirm: "content-hash" },
  ],
  ["cancel", { token: "review-token" }, "POST", "/packs/cancel", { token: "review-token" }],
  [
    "settings_set",
    { scope: "user", id: "owner/name", enabled: false, config: { a: 1 } },
    "PUT",
    "/packs/owner/name/settings",
    { enabled: false, config: { a: 1 } },
  ],
  ["remove", { scope: "user", id: "owner/name", force: true }, "DELETE", "/packs/owner/name", undefined],
  ["validate", { path: "/fixture/pack" }, "POST", "/packs/validate", { path: "/fixture/pack" }],
  ["test", { path: "/fixture/pack", tag: "v1", dryRun: true }, "POST", "/packs/test", { path: "/fixture/pack", tag: "v1", dryRun: true }],
  [
    "publish",
    { path: "/fixture/pack", tag: "v1", dryRun: false },
    "POST",
    "/packs/publish",
    { path: "/fixture/pack", tag: "v1", dryRun: false },
  ],
] as const)("%s preserves two-phase pack HTTP contracts", async (...[operation, args, method, path, body]) => {
  const { client, calls } = await setup({ options: { approve: async () => true } });
  try {
    expect((await client.callTool({ name: `arise_pack_${operation}`, arguments: args })).isError).not.toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe(method);
    expect(calls[0]?.url.pathname).toBe(`/api${path}`);
    expect(calls[0]?.body).toEqual(body);
    if (operation === "search") expect(calls[0]?.url.searchParams.get("index")).toBe("index-a,index-b");
    if (operation === "remove") expect(calls[0]?.url.searchParams.get("force")).toBe("true");
  } finally {
    await client.close();
  }
});

it.each([409, 410, 422])("preserves pack review rejection %s without retry", async (status) => {
  const { client, calls } = await setup({
    options: { approve: async () => true },
    reply: () => Response.json({ error: "review expired or content changed", reasons: ["mismatch"], needsConfirm: true }, { status }),
  });
  try {
    const result = await client.callTool({ name: "arise_pack_install", arguments: { token: "review", confirm: "different" } });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { httpStatus: status, reasons: ["mismatch"], needsConfirm: true } });
    expect(calls).toHaveLength(1);
  } finally {
    await client.close();
  }
});

it("does not treat the pack content confirmation as human approval", async () => {
  const { client, calls } = await setup();
  try {
    expect((await client.callTool({ name: "arise_pack_install", arguments: { token: "review", confirm: "hash" } })).isError).toBe(true);
    expect(calls).toHaveLength(0);
  } finally {
    await client.close();
  }
});
