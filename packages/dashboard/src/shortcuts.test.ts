import { describe, expect, it } from "bun:test";
import {
  ACTIONS,
  advance,
  continuations,
  chordOf,
  conflictOf,
  defaultBindings,
  effectiveBindings,
  IDLE,
  isGlobalChord,
  isRepeatableChord,
  isTypingTarget,
  isValidChord,
  isValidSequence,
  closesHelp,
  shouldHandle,
  type Bindings,
  type KeyLike,
  type MatchState,
} from "./shortcuts";

function key(k: string, mods: Partial<KeyLike> = {}): KeyLike {
  return { key: k, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...mods };
}

function press(state: MatchState, chord: string, bindings: Bindings, now: number) {
  return advance(state, chord, bindings, { now });
}

describe("chords", () => {
  it("normalises key events", () => {
    expect(chordOf(key("g"))).toBe("g");
    expect(chordOf(key("G", { shiftKey: true }))).toBe("shift+g");
    expect(chordOf(key("?", { shiftKey: true }))).toBe("?");
    expect(chordOf(key("b", { ctrlKey: true }))).toBe("ctrl+b");
    expect(chordOf(key(" "))).toBe("Space");
    expect(chordOf(key("Escape"))).toBe("Escape");
    expect(chordOf(key("Tab", { shiftKey: true }))).toBe("shift+Tab");
  });

  it("ignores bare modifiers", () => {
    expect(chordOf(key("Shift", { shiftKey: true }))).toBeNull();
    expect(chordOf(key("Control", { ctrlKey: true }))).toBeNull();
  });

  it("validates canonical chords and sequences", () => {
    expect(isValidChord("g")).toBe(true);
    expect(isValidChord("ctrl+alt+k")).toBe(true);
    expect(isValidChord("alt+ctrl+k")).toBe(false);
    expect(isValidChord("G")).toBe(false);
    expect(isValidChord("shift+?")).toBe(false);
    expect(isValidChord("ctrl+")).toBe(false);
    expect(isValidChord("")).toBe(false);
    expect(isValidSequence("g q")).toBe(true);
    expect(isValidSequence("g q w e")).toBe(false);
    expect(isValidSequence("g  q")).toBe(false);
  });
});

describe("default bindings", () => {
  it("are valid and conflict free", () => {
    const bindings = defaultBindings();
    for (const action of ACTIONS) {
      expect(isValidSequence(action.binding)).toBe(true);
      expect(conflictOf(bindings, action.id, action.binding)).toBeNull();
    }
  });

  it("apply overrides including disabling", () => {
    const bindings = effectiveBindings({ "go.agents": "g z", help: null });
    expect(bindings["go.agents"]).toBe("g z");
    expect(bindings.help).toBeNull();
    expect(bindings["go.quests"]).toBe("g q");
  });
});

describe("conflicts", () => {
  const bindings = defaultBindings();

  it("detects identical bindings", () => {
    expect(conflictOf(bindings, "go.agents", "g q")).toBe("go.quests");
  });

  it("detects prefix overlaps in both directions", () => {
    expect(conflictOf(bindings, "focusPrompt", "g")).not.toBeNull();
    expect(conflictOf(bindings, "go.agents", "n x")).toBe("focusPrompt");
  });

  it("allows an action to keep its own binding and ignores disabled ones", () => {
    expect(conflictOf(bindings, "go.quests", "g q")).toBeNull();
    expect(conflictOf({ ...bindings, "go.quests": null }, "go.agents", "g q")).toBeNull();
  });
});

describe("sequence matching", () => {
  const bindings = defaultBindings();

  it("matches single chords", () => {
    expect(press(IDLE, "n", bindings, 0).action).toBe("focusPrompt");
    expect(press(IDLE, "?", bindings, 0).action).toBe("help");
  });

  it("matches a g-prefixed sequence", () => {
    const first = press(IDLE, "g", bindings, 100);
    expect(first.pending).toBe(true);
    expect(first.action).toBeNull();
    const second = press(first.state, "l", bindings, 400);
    expect(second.action).toBe("go.logs");
    expect(second.state).toEqual(IDLE);
  });

  it("expires a pending prefix after the timeout", () => {
    const first = press(IDLE, "g", bindings, 0);
    const late = press(first.state, "z", bindings, 5000);
    expect(late.action).toBeNull();
    expect(late.pending).toBe(false);
  });

  it("restarts when a wrong second key is a valid start", () => {
    const first = press(IDLE, "g", bindings, 0);
    const wrong = press(first.state, "?", bindings, 100);
    expect(wrong.action).toBe("help");
    const restart = press(first.state, "g", bindings, 100);
    expect(restart.pending).toBe(true);
  });

  it("returns nothing for unbound keys and resets the buffer", () => {
    const first = press(IDLE, "g", bindings, 0);
    const none = press(first.state, "z", bindings, 100);
    expect(none).toEqual({ state: IDLE, action: null, pending: false });
  });

  it("respects disabled bindings and custom bindings", () => {
    const custom = effectiveBindings({ "go.logs": "ctrl+l", help: null });
    expect(press(IDLE, "?", custom, 0).action).toBeNull();
    expect(press(IDLE, "ctrl+l", custom, 0).action).toBe("go.logs");
    const g = press(IDLE, "g", custom, 0);
    expect(press(g.state, "z", custom, 10).action).toBeNull();
  });
});

describe("typing guard", () => {
  it("detects editable targets", () => {
    expect(isTypingTarget({ tagName: "INPUT" })).toBe(true);
    expect(isTypingTarget({ tagName: "textarea" })).toBe(true);
    expect(isTypingTarget({ tagName: "SELECT" })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTypingTarget({ tagName: "BUTTON" })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it("ignores keys in inputs except Escape", () => {
    const base = { target: { tagName: "INPUT" }, repeat: false, composing: false, modalOpen: false };
    expect(shouldHandle({ ...base, chord: "n" })).toBe(false);
    expect(shouldHandle({ ...base, chord: "Escape" })).toBe(true);
    expect(shouldHandle({ ...base, target: { tagName: "BODY" }, chord: "n" })).toBe(true);
  });

  it("closes the help dialog only for actions that leave it", () => {
    expect(closesHelp("go.quests")).toBe(true);
    expect(closesHelp("focusPrompt")).toBe(true);
    expect(closesHelp("toggleSidebar")).toBe(true);
    expect(closesHelp("help")).toBe(false);
    expect(closesHelp("close")).toBe(false);
    expect(closesHelp("page.find")).toBe(false);
    expect(closesHelp("page.find.cmd")).toBe(false);
  });

  it("ignores repeats, composition, modals and bare modifiers", () => {
    const base = { target: { tagName: "BODY" }, chord: "n", repeat: false, composing: false, modalOpen: false };
    expect(shouldHandle({ ...base, repeat: true })).toBe(false);
    expect(shouldHandle({ ...base, composing: true })).toBe(false);
    expect(shouldHandle({ ...base, modalOpen: true })).toBe(false);
    expect(shouldHandle({ ...base, chord: null })).toBe(false);
  });

  it("lets repeatable chords fire while the key is held", () => {
    const base = { target: { tagName: "BODY" }, chord: "ctrl+d", repeat: true, composing: false, modalOpen: false };
    expect(shouldHandle(base)).toBe(false);
    expect(shouldHandle({ ...base, repeatable: true })).toBe(true);
    expect(shouldHandle({ ...base, repeatable: true, composing: true })).toBe(false);
    expect(isRepeatableChord("ctrl+d", effectiveBindings({}))).toBe(true);
    expect(isRepeatableChord("ctrl+u", effectiveBindings({}))).toBe(true);
    expect(isRepeatableChord("j", effectiveBindings({}))).toBe(true);
    expect(isRepeatableChord("k", effectiveBindings({}))).toBe(true);
    expect(isRepeatableChord("x", effectiveBindings({ "list.next": "x" }))).toBe(true);
    expect(isRepeatableChord("j", effectiveBindings({ "list.next": "x" }))).toBe(false);
    expect(isRepeatableChord("d", effectiveBindings({}))).toBe(false);
    expect(isRepeatableChord("n", effectiveBindings({}))).toBe(false);
    expect(isRepeatableChord(null, effectiveBindings({}))).toBe(false);
  });
});

describe("global and hint helpers", () => {
  it("global chords work in inputs", () => {
    const base = { target: { tagName: "INPUT" }, repeat: false, composing: false, modalOpen: false };
    expect(shouldHandle({ ...base, chord: "ctrl+k", global: true })).toBe(true);
    expect(shouldHandle({ ...base, chord: "j" })).toBe(false);
  });
  it("lists continuations of a prefix", () => {
    const labels = continuations(["g"], defaultBindings()).map((c) => c.chord);
    expect(labels).toContain("q");
    expect(labels).toContain("o");
    expect(isGlobalChord("ctrl+k", defaultBindings())).toBe(true);
    expect(isGlobalChord("j", defaultBindings())).toBe(false);
  });
});
