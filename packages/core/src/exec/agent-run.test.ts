import { expect, test } from "bun:test";
import { parseConfig } from "../config.js";
import { ConfigError } from "../fsm/errors.js";
import { Lifecycle } from "../lifecycle.js";
import { Store } from "../store/index.js";
import { AGENTS, tree } from "../test-support.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { mustAgent } from "./agent-run.js";
import type { EngineDeps } from "./deps.js";

test("mustAgent rejects unknown refs", () => {
  const home = tree(AGENTS);
  const registries = loadRegistries(standardLayers(home, null));
  const store = new Store();
  const d = { ...registries, store, life: new Lifecycle(store), config: parseConfig("") } as EngineDeps;
  expect(mustAgent(d, "worker").id).toBe("worker");
  expect(() => mustAgent(d, "ghost")).toThrow(ConfigError);
});
