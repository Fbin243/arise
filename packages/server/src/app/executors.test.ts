import { expect, test } from "bun:test";
import { setup } from "./test-support.js";

test("the runtime factory gives every repo its own executor and dispatcher, apart from the base runtime", () => {
  const { engine, rt } = setup();
  const { base, repos } = engine.config;
  expect(repos.get(rt.id)).toBe(rt);
  expect(rt.dispatcher).not.toBe(base.dispatcher);
  expect(rt.pipeline).not.toBe(base.pipeline);
  expect(rt.path).not.toBeNull();
  expect(base.path).toBeNull();
  expect(engine.config.runtimeFor({ repo_id: rt.id })).toBe(rt);
  expect(engine.config.runtimeFor({ repo_id: null })).toBe(base);
});
