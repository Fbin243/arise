import { expect, test } from "bun:test";
import { tree } from "../test-support.js";
import { standardLayers } from "./load.js";
import { loadRegistries, warnRegistries } from "./validate.js";
import { deprecatedChannelWarnings } from "./warnings.js";

function registries(files: Record<string, string>) {
  const home = tree({ "config.yaml": "configVersion: 1\n", ...files });
  return loadRegistries(standardLayers(home, null, "/nonexistent"));
}

test("warns once about an enabled channel that sets receive", () => {
  const r = registries({ "channels/c.yaml": "send: c.py\nreceive: hook1\n" });
  expect(deprecatedChannelWarnings(r)).toEqual([
    'channel c: "receive" is ignored and will be removed; use a webhook plus routes to receive requests',
  ]);
  expect(warnRegistries(r)).toEqual(deprecatedChannelWarnings(r));
});

test("does not warn without receive or for a disabled channel", () => {
  const r = registries({
    "channels/a.yaml": "send: a.py\n",
    "channels/b.yaml": "send: b.py\nreceive: hook1\nenabled: false\n",
  });
  expect(deprecatedChannelWarnings(r)).toEqual([]);
});
