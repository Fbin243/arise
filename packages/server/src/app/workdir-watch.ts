import { watch } from "node:fs";

interface Listener {
  changed(): void;
  failed(error: Error): void;
}

let active = 0;

interface WatcherHandle {
  close(): void;
  on(event: "error", failed: Listener["failed"]): void;
}

type OpenWatcher = (path: string, options: { persistent: boolean }, changed: () => void) => WatcherHandle;

export function watchWorkdir(paths: readonly string[], listener: Listener, openWatcher: OpenWatcher = watch): () => void {
  const handles: WatcherHandle[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = 0;
  let closed = false;
  const queue = () => {
    if (closed) return;
    if (!timer) started = Date.now();
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        timer = undefined;
        if (!closed) listener.changed();
      },
      Math.max(0, Math.min(250, started + 1000 - Date.now())),
    );
  };
  for (const path of paths.slice(0, 64)) {
    if (active >= 256) {
      listener.failed(new Error("watch capacity reached"));
      break;
    }
    try {
      const handle = openWatcher(path, { persistent: false }, queue);
      handle.on("error", listener.failed);
      handles.push(handle);
      active++;
    } catch (error) {
      listener.failed(error instanceof Error ? error : new Error(String(error)));
    }
  }
  return () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    for (const handle of handles) handle.close();
    active -= handles.length;
  };
}
