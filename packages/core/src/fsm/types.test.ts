import { describe, expect, it } from "bun:test";
import { ALLOWED_EVENTS } from "./transition.js";
import { DETAIL_MAX, EVENT_TYPES, STEP_STATES } from "./types.js";

describe("fsm types", () => {
  it("lists every state and every event type once", () => {
    expect(new Set(STEP_STATES).size).toBe(STEP_STATES.length);
    expect(new Set(EVENT_TYPES).size).toBe(EVENT_TYPES.length);
    expect(Object.keys(ALLOWED_EVENTS).sort()).toEqual([...STEP_STATES].sort());
  });

  it("only allows event types that exist", () => {
    for (const state of STEP_STATES) {
      for (const type of ALLOWED_EVENTS[state]) expect(EVENT_TYPES).toContain(type);
    }
  });

  it("keeps stored details to the legacy column limit", () => {
    expect(DETAIL_MAX).toBe(4000);
  });
});
