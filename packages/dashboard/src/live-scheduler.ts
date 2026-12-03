import type { Query, QueryCacheNotifyEvent, QueryClient, QueryKey } from "@tanstack/react-query";
import { blockedRefresh } from "./refresh-guard-state";

export const REFRESH_WINDOW = 1500;

interface Clock {
  now(): number;
  later(run: () => void, delay: number): ReturnType<typeof setTimeout>;
  cancel(timer: ReturnType<typeof setTimeout>): void;
}

export const liveClock: Clock = {
  now: () => performance.now(),
  later: (run, delay) => setTimeout(run, delay),
  cancel: (timer) => clearTimeout(timer),
};

interface Work {
  pending: boolean;
  next: number;
  timer?: ReturnType<typeof setTimeout>;
}

const schedulers = new WeakMap<QueryClient, RefreshScheduler>();

export function shouldRefetchOnMount(client: QueryClient, hash: string): boolean {
  const query = client.getQueryCache().get(hash);
  return query === undefined || !schedulers.get(client)?.hasPending(query);
}

export class RefreshScheduler {
  private readonly work = new Map<Query, Work>();
  private readonly unsubscribe: () => void;

  constructor(
    private readonly client: QueryClient,
    private readonly visible: () => boolean,
    private readonly clock: Clock = liveClock,
  ) {
    const cache = client.getQueryCache();
    this.unsubscribe = cache.subscribe((event) => this.cacheChanged(event));
    schedulers.set(client, this);
  }

  hasPending(query: Query): boolean {
    return this.work.get(query)?.pending === true;
  }

  request(matches: (key: QueryKey) => boolean): void {
    for (const query of this.client.getQueryCache().getAll()) {
      if (!matches(query.queryKey)) continue;
      const work = this.work.get(query) ?? { pending: false, next: 0 };
      work.pending = true;
      this.work.set(query, work);
      this.run(query, work);
    }
  }

  resume(): void {
    for (const [query, work] of this.work) if (work.pending) this.run(query, work);
  }

  stop(): void {
    this.unsubscribe();
    schedulers.delete(this.client);
    for (const [query, work] of this.work) this.remove(query, work);
  }

  private cacheChanged({ query, type }: QueryCacheNotifyEvent): void {
    const work = this.work.get(query);
    if (work === undefined) return;
    if (type === "removed") this.remove(query, work);
    else if (work.pending && (type === "updated" || type === "observerAdded" || type === "observerOptionsUpdated")) {
      if (query.state.fetchStatus !== "idle") return;
      queueMicrotask(() => {
        if (this.work.get(query) === work && work.pending) this.run(query, work);
      });
    }
  }

  private remove(query: Query, work: Work): void {
    if (work.timer !== undefined) this.clock.cancel(work.timer);
    this.work.delete(query);
  }

  private run(query: Query, work: Work): void {
    if (!query.isActive() || !this.visible()) {
      query.invalidate();
      return;
    }
    if (blockedRefresh(this.client, query)) {
      work.pending = false;
      query.invalidate();
      if (work.timer === undefined) this.remove(query, work);
      return;
    }
    if (work.timer !== undefined || query.state.fetchStatus !== "idle") return;
    this.refresh(query, work);
  }

  private refresh(query: Query, work: Work): void {
    const now = this.clock.now();
    const delay = Math.max(0, work.next - now);
    if (delay > 0) {
      this.wakeAfter(query, work, delay);
      return;
    }
    work.pending = false;
    work.next = now + REFRESH_WINDOW;
    this.wakeAfter(query, work, REFRESH_WINDOW);
    void query.fetch(undefined, { cancelRefetch: false }).then(
      () => this.settled(query, work),
      () => this.settled(query, work),
    );
  }

  private settled(query: Query, work: Work): void {
    if (this.work.get(query) === work && work.pending) this.run(query, work);
  }

  private wakeAfter(query: Query, work: Work, delay: number): void {
    work.timer = this.clock.later(() => {
      delete work.timer;
      if (work.pending) this.run(query, work);
      else this.remove(query, work);
    }, delay);
  }
}
