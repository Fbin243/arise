type Handler = (data: string) => void;

let source: EventSource | null = null;
const handlers = new Map<string, Set<Handler>>();
const bound = new Set<string>();

function connection(): EventSource {
  if (source === null) source = new EventSource("/api/events");
  return source;
}

function bind(event: string): void {
  if (bound.has(event)) return;
  bound.add(event);
  connection().addEventListener(event, (ev) => {
    for (const h of handlers.get(event) ?? []) h((ev as MessageEvent<string>).data);
  });
}

function release(): void {
  const open = [...handlers.values()].some((set) => set.size > 0);
  if (open || source === null) return;
  source.close();
  source = null;
  bound.clear();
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
