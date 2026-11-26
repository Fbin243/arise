import { describe, expect, it } from "bun:test";
import { type Bridge, type Surface, start } from "./app.js";

function setup(initial: unknown) {
  const calls: string[] = [];
  const screens: string[] = [];
  let push: (payload: unknown) => void = () => undefined;
  let act: (action: string) => void = () => undefined;
  const bridge: Bridge = {
    invoke: (command) => {
      calls.push(command);
      return Promise.resolve(command === "status" ? initial : undefined);
    },
    listen: (handler) => {
      push = handler;
      return Promise.resolve();
    },
  };
  const surface: Surface = {
    show: (html) => screens.push(html),
    onAction: (handler) => {
      act = handler;
    },
  };
  return { bridge, surface, calls, screens, push: (payload: unknown) => push(payload), act: (action: string) => act(action) };
}

describe("start", () => {
  it("renders the initial screen then the status reported by the shell", async () => {
    const t = setup({ kind: "starting", step: "waiting" });
    await start(t.bridge, t.surface);
    expect(t.screens[0]).toContain("Looking for a running daemon");
    expect(t.screens.at(-1)).toContain("Waiting for the daemon");
    expect(t.calls).toEqual(["status"]);
  });

  it("follows pushed events and ignores malformed ones", async () => {
    const t = setup({ kind: "starting", step: "checking" });
    await start(t.bridge, t.surface);
    const before = t.screens.length;
    t.push({ nonsense: true });
    expect(t.screens.length).toBe(before);
    t.push({ kind: "failed", reason: "port_busy", detail: "Port 7777 is busy", port: 7777 });
    expect(t.screens.at(-1)).toContain("Port already in use");
  });

  it("retries through the shell and goes back to the starting screen", async () => {
    const t = setup({ kind: "failed", reason: "timeout", detail: "slow", port: undefined });
    await start(t.bridge, t.surface);
    expect(t.screens.at(-1)).toContain('data-action="retry"');
    t.act("retry");
    expect(t.calls).toContain("retry");
    expect(t.screens.at(-1)).toContain("Starting Arise");
  });

  it("opens the logs and ignores unknown actions", async () => {
    const t = setup({ kind: "ready" });
    await start(t.bridge, t.surface);
    t.act("logs");
    t.act("noop");
    expect(t.calls).toEqual(["status", "open_logs"]);
  });
});
