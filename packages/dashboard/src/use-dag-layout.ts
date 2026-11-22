import { useEffect, useState } from "react";
import { type DagEdgeInput, type DagLayout, type DagNodeInput, EMPTY_LAYOUT, layoutDag, layoutKey } from "./dag";

const cache = new Map<string, DagLayout>();
const LIMIT = 50;

function remember(key: string, layout: DagLayout): void {
  cache.set(key, layout);
  if (cache.size <= LIMIT) return;
  const oldest = cache.keys().next();
  if (oldest.done !== true) cache.delete(oldest.value);
}

export interface DagState {
  layout: DagLayout;
  ready: boolean;
  error: string | null;
}

export function useDagLayout(nodes: DagNodeInput[], edges: DagEdgeInput[]): DagState {
  const key = layoutKey(nodes, edges);
  const [state, setState] = useState<DagState>(() => {
    const hit = cache.get(key);
    return { layout: hit ?? EMPTY_LAYOUT, ready: hit !== undefined, error: null };
  });
  useEffect(() => {
    const hit = cache.get(key);
    if (hit !== undefined) {
      setState({ layout: hit, ready: true, error: null });
      return;
    }
    let live = true;
    const [n, e]: [DagNodeInput[], DagEdgeInput[]] = JSON.parse(key);
    layoutDag(n, e).then(
      (layout) => {
        remember(key, layout);
        if (live) setState({ layout, ready: true, error: null });
      },
      (err: unknown) => {
        if (live) setState((s) => ({ ...s, ready: true, error: err instanceof Error ? err.message : String(err) }));
      },
    );
    return () => {
      live = false;
    };
  }, [key]);
  return state;
}
