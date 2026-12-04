import { watch, type FSWatcher } from "node:fs";

interface Listener {
  changed(): void;
  failed(error: Error): void;
}

let active = 0;

export function watchWorkdir(paths: readonly string[], listener: Listener): () => void {
  const handles: FSWatcher[] = [];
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
      const handle = watch(path, { persistent: false }, queue);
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
