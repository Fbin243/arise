import { describe, expect, it } from "bun:test";
import {
  ACTIONS,
  advance,
  continuations,
  chordOf,
  conflictOf,
  defaultKeymap,
  effectiveKeymap,
  IDLE,
  isGlobalChord,
  isRepeatableChord,
  isTypingTarget,
  isValidChord,
  isValidSequence,
  closesHelp,
  shouldHandle,
  type Keymap,
  type KeyLike,
  type MatchState,
} from "./keymap";

function key(k: string, mods: Partial<KeyLike> = {}): KeyLike {
  return { key: k, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...mods };
}

function press(state: MatchState, chord: string, keymap: Keymap, now: number) {
  return advance(state, chord, keymap, { now });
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

describe("default keymap", () => {
  it("opens the Arise bubble with g h rather than navigating to legacy Chat", () => {
    const map = defaultKeymap();
    const prefix = press(IDLE, "g", map, 0);
    expect(press(prefix.state, "h", map, 1).action).toBe("go.chat");
    expect(ACTIONS.find((action) => action.id === "go.chat")).toMatchObject({ tab: null, label: "Open Arise chat" });
    const custom = effectiveKeymap({ "go.chat": ["ctrl+shift+c"] });
    expect(press(IDLE, "ctrl+shift+c", custom, 0).action).toBe("go.chat");
  });
  it("is valid and conflict free", () => {
    const keymap = defaultKeymap();
    for (const action of ACTIONS) {
      expect(action.keys.length).toBeGreaterThan(0);
      for (const key of action.keys) {
        expect(isValidSequence(key)).toBe(true);
        expect(conflictOf(keymap, action.id, key)).toBeNull();
      }
    }
  });

  it("binds several keys to one action", () => {
    const keymap = defaultKeymap();
    expect(keymap["history.back"]).toEqual(["shift+h", "ctrl+o"]);
    expect(keymap["history.forward"]).toEqual(["shift+l", "ctrl+i"]);
    expect(keymap.palette).toEqual(["ctrl+k", "meta+k"]);
    expect(keymap["page.find"]).toEqual(["ctrl+f", "meta+f"]);
  });

  it("apply overrides including disabling", () => {
    const keymap = effectiveKeymap({ "go.agents": ["g z", "ctrl+g"], help: [] });
    expect(keymap["go.agents"]).toEqual(["g z", "ctrl+g"]);
    expect(keymap.help).toEqual([]);
    expect(keymap["go.quests"]).toEqual(["g q"]);
  });
});

describe("conflicts", () => {
  const keymap = defaultKeymap();

  it("detects identical keys", () => {
    expect(conflictOf(keymap, "go.agents", "g q")).toBe("go.quests");
    expect(conflictOf(keymap, "go.agents", "ctrl+o")).toBe("history.back");
    expect(conflictOf(keymap, "go.agents", "meta+k")).toBe("palette");
  });

  it("detects prefix overlaps in both directions", () => {
    expect(conflictOf(keymap, "focusPrompt", "g")).not.toBeNull();
    expect(conflictOf(keymap, "go.agents", "n x")).toBe("focusPrompt");
  });

  it("allows an action to keep its own keys and ignores disabled ones", () => {
    expect(conflictOf(keymap, "go.quests", "g q")).toBeNull();
    expect(conflictOf(keymap, "history.back", "ctrl+o")).toBeNull();
    expect(conflictOf({ ...keymap, "go.quests": [] }, "go.agents", "g q")).toBeNull();
  });
});

describe("sequence matching", () => {
  const keymap = defaultKeymap();

  it("matches single chords", () => {
    expect(press(IDLE, "n", keymap, 0).action).toBe("focusPrompt");
    expect(press(IDLE, "?", keymap, 0).action).toBe("help");
  });

  it("matches a g-prefixed sequence", () => {
    const first = press(IDLE, "g", keymap, 100);
    expect(first.pending).toBe(true);
    expect(first.action).toBeNull();
    const second = press(first.state, "l", keymap, 400);
    expect(second.action).toBe("go.logs");
    expect(second.state).toEqual(IDLE);
  });

  it("expires a pending prefix after the timeout", () => {
    const first = press(IDLE, "g", keymap, 0);
    const late = press(first.state, "z", keymap, 5000);
    expect(late.action).toBeNull();
    expect(late.pending).toBe(false);
  });

  it("restarts when a wrong second key is a valid start", () => {
    const first = press(IDLE, "g", keymap, 0);
    const wrong = press(first.state, "?", keymap, 100);
    expect(wrong.action).toBe("help");
    const restart = press(first.state, "g", keymap, 100);
    expect(restart.pending).toBe(true);
  });

  it("returns nothing for unbound keys and resets the buffer", () => {
    const first = press(IDLE, "g", keymap, 0);
    const none = press(first.state, "z", keymap, 100);
    expect(none).toEqual({ state: IDLE, action: null, pending: false });
  });

  it("matches every key of an action", () => {
    expect(press(IDLE, "shift+h", keymap, 0).action).toBe("history.back");
    expect(press(IDLE, "ctrl+o", keymap, 0).action).toBe("history.back");
    expect(press(IDLE, "ctrl+i", keymap, 0).action).toBe("history.forward");
    expect(press(IDLE, "meta+k", keymap, 0).action).toBe("palette");
    const custom = effectiveKeymap({ "go.logs": ["g l", "ctrl+l"] });
    expect(press(IDLE, "ctrl+l", custom, 0).action).toBe("go.logs");
    const g = press(IDLE, "g", custom, 0);
    expect(press(g.state, "l", custom, 10).action).toBe("go.logs");
  });

  it("respects disabled keys and custom keys", () => {
    const custom = effectiveKeymap({ "go.logs": ["ctrl+l"], help: [] });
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
    expect(isRepeatableChord("ctrl+d", effectiveKeymap({}))).toBe(true);
    expect(isRepeatableChord("ctrl+u", effectiveKeymap({}))).toBe(true);
    expect(isRepeatableChord("j", effectiveKeymap({}))).toBe(true);
    expect(isRepeatableChord("k", effectiveKeymap({}))).toBe(true);
    expect(isRepeatableChord("x", effectiveKeymap({ "list.next": ["x"] }))).toBe(true);
    expect(isRepeatableChord("j", effectiveKeymap({ "list.next": ["x"] }))).toBe(false);
    for (const chord of ["h", "l", "shift+h", "shift+l", "ctrl+o", "ctrl+i", "shift+ArrowRight", "shift+ArrowLeft"]) {
      expect(isRepeatableChord(chord, effectiveKeymap({}))).toBe(true);
    }
    for (const chord of ["g", "o", "u", "f", "p", "?", "Escape", "ctrl+k", "ctrl+b", "meta+Backspace"]) {
      expect(isRepeatableChord(chord, effectiveKeymap({}))).toBe(false);
    }
    expect(isRepeatableChord("ctrl+o", effectiveKeymap({ "history.back": ["shift+h"] }))).toBe(false);
    expect(isRepeatableChord("d", effectiveKeymap({}))).toBe(false);
    expect(isRepeatableChord("n", effectiveKeymap({}))).toBe(false);
    expect(isRepeatableChord(null, effectiveKeymap({}))).toBe(false);
  });
});

describe("global and hint helpers", () => {
  it("global chords work in inputs", () => {
    const base = { target: { tagName: "INPUT" }, repeat: false, composing: false, modalOpen: false };
    expect(shouldHandle({ ...base, chord: "ctrl+k", global: true })).toBe(true);
    expect(shouldHandle({ ...base, chord: "j" })).toBe(false);
  });
  it("lists continuations of a prefix", () => {
    const labels = continuations(["g"], defaultKeymap()).map((c) => c.chord);
    expect(labels).toContain("q");
    expect(labels).toContain("o");
    expect(isGlobalChord("ctrl+k", defaultKeymap())).toBe(true);
    expect(isGlobalChord("j", defaultKeymap())).toBe(false);
  });
});
