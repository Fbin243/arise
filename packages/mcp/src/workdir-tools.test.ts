import { expect, it } from "bun:test";
import { setup } from "./test-fixture.js";

async function queryOf(name: string, args: Record<string, unknown>): Promise<Record<string, string>> {
  const { client, calls } = await setup();
  try {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).not.toBe(true);
    return Object.fromEntries(calls.at(-1)?.url.searchParams ?? []);
  } finally {
    await client.close();
  }
}

it("maps diff options onto the query", async () => {
  expect(await queryOf("arise_workdir_diff", { id: "q", path: "a.ts", from: "b.ts", context: 5, ignoreWhitespace: true })).toEqual({
    path: "a.ts",
    from: "b.ts",
    context: "5",
    ws: "1",
  });
  expect(await queryOf("arise_workdir_diff", { id: "q", path: "a.ts" })).toEqual({ path: "a.ts", ws: "0" });
});

it("defaults tree to the root and file to the working copy", async () => {
  expect(await queryOf("arise_workdir_tree", { id: "q" })).toEqual({ path: "" });
  expect(await queryOf("arise_workdir_file", { id: "q", path: "a.ts" })).toEqual({ path: "a.ts", rev: "work" });
});

it("passes saved range selectors and exposes patch and editor operations", async () => {
  expect(await queryOf("arise_workdir_changes", { id: "q", range: "r" })).toEqual({ range: "r" });
  expect(await queryOf("arise_workdir_diff", { id: "q", path: "a", range: "r" })).toEqual({ path: "a", ws: "0", range: "r" });
  expect(await queryOf("arise_workdir_file", { id: "q", path: "a", range: "r" })).toEqual({ path: "a", rev: "work", range: "r" });
  expect(await queryOf("arise_workdir_ranges", { id: "q" })).toEqual({});
  expect(await queryOf("arise_workdir_patch", { id: "q", path: "a", range: "r" })).toEqual({ path: "a", range: "r" });
  const { client, calls } = await setup();
  try {
    const result = await client.callTool({ name: "arise_workdir_editor", arguments: { id: "q", path: "a b.ts" } });
    expect(result.isError).not.toBe(true);
    expect(calls.at(-1)).toMatchObject({ body: { path: "a b.ts" } });
  } finally {
    await client.close();
  }
});
