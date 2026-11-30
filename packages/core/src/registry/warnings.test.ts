import { expect, test } from "bun:test";
import { tree } from "../test-support.js";
import { standardLayers } from "./load.js";
import { loadRegistries, warnRegistries } from "./validate.js";
import { agentToolWarnings, deprecatedChannelWarnings } from "./warnings.js";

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

const TOGGLES = new Set(["webfetch", "*"]);

function agentRegistries(tools: string) {
  return registries({
    "tools/lint.yaml": "command: eslint\n",
    "tools/off.yaml": "enabled: false\ncommand: eslint\n",
    "agents/w.yaml": `model: p/m\nruntimeOptions:\n  opencode:\n    tools:\n${tools}`,
  });
}

test("warns about an unknown id in the opencode tools map", () => {
  const warnings = agentToolWarnings(agentRegistries("      lnt: true\n"), TOGGLES);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain('"lnt"');
});

test("accepts registry tools and runtime toggles", () => {
  expect(agentToolWarnings(agentRegistries('      lint: true\n      webfetch: true\n      "*": false\n'), TOGGLES)).toEqual([]);
});

test("warns about a disabled registry tool", () => {
  expect(agentToolWarnings(agentRegistries("      off: true\n"), TOGGLES).join()).toContain("disabled");
});
