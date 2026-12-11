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
    expect(t.screens.at(-1)).toContain('<li class="now"><svg class="sys-loader"');
    expect(t.screens.at(-1)).toContain("<span>Looking for a running daemon…</span></li>");
    expect(t.screens.at(-1)).not.toContain("data-action");
  });

  it("appends each distinct step as a log line and drops repeats", async () => {
    const t = setup({ kind: "starting", step: "checking" });
    await start(t.bridge, t.surface);
    t.push({ kind: "starting", step: "spawning" });
    t.push({ kind: "starting", step: "spawning" });
    t.push({ kind: "starting", step: "waiting" });
    t.push({ kind: "ready" });
    const last = t.screens.at(-1) ?? "";
    expect(last.match(/<li class="done">/g)?.length).toBe(3);
    expect(last).toContain('<li class="done"><span>Starting the daemon…</span></li>');
    expect(last).toContain('<li class="now"><span>Opening the dashboard…</span></li>');
    expect(last.indexOf("Looking for")).toBeLessThan(last.indexOf("Starting the daemon"));
  });

  it("clears the log after a failure and restarts it on retry", async () => {
    const t = setup({ kind: "starting", step: "spawning" });
    await start(t.bridge, t.surface);
    t.push({ kind: "failed", reason: "timeout", detail: "slow", port: undefined });
    expect(t.screens.at(-1)).not.toContain("Starting the daemon");
    t.act("retry");
    const last = t.screens.at(-1) ?? "";
    expect(last).not.toContain("Starting the daemon");
    expect(last.match(/<li/g)?.length).toBe(1);
  });

  it("opens the logs and ignores unknown actions", async () => {
    const t = setup({ kind: "ready" });
    await start(t.bridge, t.surface);
    t.act("logs");
    t.act("noop");
    expect(t.calls).toEqual(["status", "open_logs"]);
  });
});
