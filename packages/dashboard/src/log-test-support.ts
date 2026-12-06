interface LogSource {
  url: string;
  closed: boolean;
  send: (type: string, data: string, lastEventId?: string) => void;
}

export function logHistory(sources: () => LogSource[]) {
  const persisted: { id: string; ts: number; level: string; msg: string; fields: { questId: string } }[] = [];
  return {
    snapshot(url: string) {
      const entries = persisted.filter((entry) => new URL(url).searchParams.get("level") !== "warn" || entry.level === "warn");
      return Response.json({ path: "fixture", entries, cursor: String(persisted.length) });
    },
    emit(msg: string, level = "warn", questId = "quest-208") {
      const entry = { id: String(persisted.length + 1), ts: 100, level, msg, fields: { questId } };
      persisted.push(entry);
      for (const source of sources().filter((source) => !source.closed)) {
        if (level === "warn" || !source.url.includes("level=warn")) source.send("log", JSON.stringify(entry));
      }
    },
    replay() {
      const source = sources().at(-1);
      if (!source) return;
      const cursor = new URL(source.url, window.location.href).searchParams.get("cursor");
      if (cursor === null) return;
      for (const entry of persisted.slice(Math.max(0, Number(cursor) - 1))) {
        if (entry.level === "warn") source.send("log", JSON.stringify(entry));
      }
      source.send("ready", "{}", String(persisted.length));
    },
  };
}

export function findJump(container: HTMLElement): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find((button) => button.textContent === "Jump to latest");
}

export function jumpToLatest(container: HTMLElement): void {
  const jump = findJump(container);
  if (!jump) throw new Error("Missing Jump to latest button");
  jump.click();
}

export function mockLogScroll(log: HTMLElement): void {
  Object.defineProperties(log, { scrollHeight: { value: 520 }, clientHeight: { value: 120 } });
  log.scrollTop = 100;
  log.dispatchEvent(new Event("scroll"));
}
