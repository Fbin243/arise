import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../src-tauri/src/updater-bridge.js", import.meta.url), "utf8");
interface Page {
  top?: unknown;
  __TAURI_INTERNALS__: { invoke(command: string, args?: unknown): Promise<unknown> };
  __ARISE_UPDATER__?: {
    protocol: number;
    status(): Promise<unknown>;
    review(tag?: string): Promise<unknown>;
    download(id: string): Promise<unknown>;
    cancel(): Promise<unknown>;
    install(id: string, confirmed: boolean): Promise<unknown>;
  };
}

test("the frozen native bridge exposes only review, bounded download, status and cancellation", async () => {
  const calls: unknown[] = [];
  const page: Page = {
    __TAURI_INTERNALS__: {
      invoke: async (command, args) => {
        calls.push([command, args]);
        return "native";
      },
    },
  };
  page.top = page;
  runInNewContext(source, { window: page });
  const bridge = page.__ARISE_UPDATER__;
  expect(bridge).toBeDefined();
  if (!bridge) throw new Error("Bridge not installed");
  expect(bridge.protocol).toBe(1);
  expect(Object.isFrozen(bridge)).toBe(true);
  expect(Object.getOwnPropertyDescriptor(page, "__ARISE_UPDATER__")?.configurable).toBe(false);
  expect(await bridge.status()).toBe("native");
  await bridge.review();
  await bridge.review("v2.0.0-rc.1");
  await bridge.download("review-id");
  await bridge.cancel();
  await bridge.install("review-id", true);
  expect(calls).toEqual([
    ["updater_status", undefined],
    ["updater_review", { tag: null }],
    ["updater_review", { tag: "v2.0.0-rc.1" }],
    ["updater_download", { reviewId: "review-id" }],
    ["updater_cancel", undefined],
    ["updater_install", { reviewId: "review-id", confirmed: true }],
  ]);
  expect(Object.keys(bridge).sort()).toEqual(["cancel", "download", "install", "protocol", "review", "status"]);
});

test("subframes do not receive the bridge and remote grants contain no installer or raw updater permissions", () => {
  const page: Page = { top: {}, __TAURI_INTERNALS__: { invoke: async () => null } };
  runInNewContext(source, { window: page });
  expect(page.__ARISE_UPDATER__).toBeUndefined();
  const access = readFileSync(new URL("../src-tauri/src/update_access.rs", import.meta.url), "utf8");
  expect(access).toContain('.remote(format!("{}/*", config.origin()))');
  expect(access.match(/\.permission\("[^"]+"\)/g)).toEqual([
    '.permission("allow-updater-status")',
    '.permission("allow-updater-review")',
    '.permission("allow-updater-download")',
    '.permission("allow-updater-cancel")',
    '.permission("allow-updater-install")',
  ]);
  expect(access).toContain(".local(false)");
  const commands = readFileSync(new URL("../src-tauri/src/update_commands.rs", import.meta.url), "utf8");
  expect(commands.match(/update_access::authorize\(&app, &window\)\?/g)).toHaveLength(5);
});
