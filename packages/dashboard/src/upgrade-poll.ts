import { authFailure, operationNotFound, reconnectDelay } from "./upgrade-model";
import type { UpgradeOperation } from "./upgrade-api";

interface UpgradeStream {
  addEventListener: (event: string, listener: () => void) => void;
  close: () => void;
  onerror: ((event: Event) => void) | null;
}

interface PollOptions {
  id: string;
  read: (id: string, signal: AbortSignal) => Promise<UpgradeOperation>;
  update: (operation: UpgradeOperation) => void;
  status: (message: string) => void;
  missing?: () => void;
  now?: () => number;
  random?: () => number;
  schedule?: (run: () => void, delay: number) => ReturnType<typeof setTimeout>;
  stream?: (url: string) => UpgradeStream;
}

export function pollUpgrade(options: PollOptions): () => void {
  const now = options.now ?? Date.now;
  const deadline = now() + 10 * 60_000;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | number | undefined;
  let nextAt = Number.POSITIVE_INFINITY;
  let source: UpgradeStream | undefined;
  let attempts = 0;
  let stopped = false;
  let lastSeq = -1;
  let committedAt: number | undefined;
  let reading = false;
  const schedule = options.schedule ?? setTimeout;
  const close = () => { source?.close(); source = undefined; };
  const queue = (delay: number) => {
    if (nextAt <= now() + delay) return;
    if (timer !== undefined) clearTimeout(timer);
    nextAt = now() + delay;
    timer = schedule(() => { nextAt = Number.POSITIVE_INFINITY; run().catch(report); }, delay);
  };
  const listen = () => {
    if (source || stopped) return;
    const create = options.stream ?? ((url: string) => new EventSource(url));
    source = create(`/api/upgrade/operations/${encodeURIComponent(options.id)}/events?after=${String(lastSeq)}`);
    const reconcile = () => queue(50);
    source.addEventListener("upgrade", reconcile);
    source.addEventListener("snapshot", reconcile);
    source.onerror = () => { close(); queue(reconnectDelay(++attempts, (options.random ?? Math.random)())); };
  };
  const report = (error: unknown) => {
    close();
    options.status(error instanceof Error ? error.message : "Monitoring stopped");
  };
  const run = async (): Promise<void> => {
    if (stopped || reading) return;
    if (now() >= deadline) { close(); options.status("Reconnect deadline reached. Resume monitoring to check its result."); return; }
    reading = true;
    try {
      const operation = await options.read(options.id, AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]));
      if (stopped) return;
      if (operation.id !== options.id) { close(); options.status("A different operation answered. Monitoring stopped."); return; }
      if (operation.seq < lastSeq) {
        options.status("An older snapshot answered; reconnecting without discarding newer progress.");
        queue(1000);
        return;
      }
      lastSeq = operation.seq;
      options.update(operation);
      options.status("");
      attempts = 0;
      if (operation.outcome !== null) {
        close();
        if (operation.outcome !== "committed") return;
        committedAt ??= now();
        if (now() - committedAt >= 35_000) return;
      } else if (typeof EventSource !== "undefined" || options.stream) listen();
      queue(5000);
    } catch (error) {
      if (stopped) return;
      close();
      if (authFailure(error)) { options.status("Sign in again to monitor this operation. No upgrade will be submitted again."); return; }
      if (operationNotFound(error)) { options.missing?.(); return; }
      options.status("Daemon restarting or unavailable; reconnecting…");
      queue(reconnectDelay(++attempts, (options.random ?? Math.random)()));
    } finally {
      reading = false;
    }
  };
  run().catch(report);
  return () => { stopped = true; controller.abort(); close(); if (timer !== undefined) clearTimeout(timer); };
}
