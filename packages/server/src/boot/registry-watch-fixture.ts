import { EventEmitter } from "node:events";
import type { RegistryWatch } from "./registry-watch.js";

type Watch = NonNullable<ConstructorParameters<typeof RegistryWatch>[0]["watch"]>;

export function manualRegistryNotifications() {
  const listeners = new Map<string, Parameters<Watch>[2]>();
  const watch: Watch = (path, _options, listener) => {
    listeners.set(path, listener);
    const handle = new EventEmitter();
    return {
      on: handle.on.bind(handle),
      close() {
        listeners.delete(path);
        handle.emit("close");
      },
    };
  };
  return {
    watch,
    notify(directory: string, name: string) {
      const listener = listeners.get(directory);
      if (listener === undefined) throw new Error(`No registry watch on ${directory}`);
      listener("rename", name);
    },
  };
}
