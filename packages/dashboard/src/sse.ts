type Handler = (data: string) => void;

let source: EventSource | null = null;
const handlers = new Map<string, Set<Handler>>();
const bound = new Set<string>();
const connectionListeners = new Set<() => void>();
let ready = false;

export function isEventStreamReady(): boolean {
  return ready;
}

export function subscribeEventStream(listener: () => void): () => void {
  connectionListeners.add(listener);
  return () => { connectionListeners.delete(listener); };
}

function setReady(next: boolean): void {
  if (ready === next) return;
  ready = next;
  for (const listener of connectionListeners) listener();
}

function connection(): EventSource {
  if (source !== null) return source;
  const current = new EventSource("/api/events");
  source = current;
  current.addEventListener("ready", () => { if (source === current) setReady(true); });
  current.addEventListener("error", () => { if (source === current) setReady(false); });
  return current;
}

function bind(event: string): void {
  if (bound.has(event)) return;
  bound.add(event);
  const current = connection();
  current.addEventListener(event, (ev) => {
    if (source !== current) return;
    for (const h of handlers.get(event) ?? []) h((ev as MessageEvent<string>).data);
  });
}

function release(): void {
  const open = [...handlers.values()].some((set) => set.size > 0);
  if (open || source === null) return;
  source.close();
  source = null;
  bound.clear();
  setReady(false);
}

export function subscribe(event: string, handler: Handler): () => void {
  const set = handlers.get(event) ?? new Set<Handler>();
  set.add(handler);
  handlers.set(event, set);
  bind(event);
  return () => {
    set.delete(handler);
    release();
  };
}
