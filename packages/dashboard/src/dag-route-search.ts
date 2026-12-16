import type { Point } from "./dag";
import { routeGrid, travelCost } from "./dag-route-space";
import type { RouteSpace } from "./dag-routing";

interface Entry {
  id: number;
  cost: number;
  rank: number;
  turns: number;
}

interface SearchState {
  grid: ReturnType<typeof routeGrid>;
  distances: Map<number, number>;
  turns: Map<number, number>;
  previous: Map<number, number>;
  heap: Entry[];
  ends: Point[];
}

function better(a: Entry, b: Entry): boolean {
  return a.rank < b.rank || (a.rank === b.rank && a.turns < b.turns);
}

function push(heap: Entry[], entry: Entry): void {
  heap.push(entry);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    const other = heap[parent];
    if (other === undefined || !better(entry, other)) break;
    heap[index] = other;
    index = parent;
  }
  heap[index] = entry;
}

function pop(heap: Entry[]): Entry | undefined {
  const first = heap[0];
  const last = heap.pop();
  if (last === undefined || heap.length === 0) return first;
  let index = 0;
  while (index * 2 + 1 < heap.length) {
    let child = index * 2 + 1;
    const right = heap[child + 1];
    const left = heap[child];
    if (right !== undefined && left !== undefined && better(right, left)) child++;
    const next = heap[child];
    if (next === undefined || !better(next, last)) break;
    heap[index] = next;
    index = child;
  }
  heap[index] = last;
  return first;
}

function restore(id: number, previous: Map<number, number>, points: Point[]): Point[] {
  const result: Point[] = [];
  let current: number | undefined = id;
  while (current !== undefined) {
    const point = points[Math.floor(current / 2)];
    if (point !== undefined) result.push(point);
    current = previous.get(current);
  }
  return result.reverse();
}

function estimate(point: Point, ends: Point[]): number {
  return Math.min(...ends.map((end) => Math.abs(point.x - end.x) + Math.abs(point.y - end.y)));
}

function seed(state: SearchState, starts: Point[]): void {
  for (const point of starts) {
    for (const axis of [0, 1]) {
      const id = state.grid.index(point) * 2 + axis;
      state.distances.set(id, 0);
      state.turns.set(id, 0);
      push(state.heap, { id, cost: 0, rank: estimate(point, state.ends), turns: 0 });
    }
  }
}

function relax(state: SearchState, entry: Entry, next: number): void {
  const a = state.grid.points[Math.floor(entry.id / 2)];
  const b = state.grid.points[next];
  if (a === undefined || b === undefined) return;
  const axis = a.x === b.x ? 0 : 1;
  const turn = Number(axis !== entry.id % 2);
  const cost = entry.cost + travelCost(a, b, state.grid.space) + turn * 32;
  const id = next * 2 + axis;
  const bends = entry.turns + turn;
  const old = state.distances.get(id) ?? Number.POSITIVE_INFINITY;
  if (!Number.isFinite(cost) || cost > old || (cost === old && bends >= (state.turns.get(id) ?? 0))) return;
  state.distances.set(id, cost);
  state.turns.set(id, bends);
  state.previous.set(id, entry.id);
  push(state.heap, { id, cost, rank: cost + estimate(b, state.ends), turns: bends });
}

export function searchRoute(starts: Point[], ends: Point[], space: RouteSpace): Point[] {
  const grid = routeGrid(starts, ends, space);
  const state: SearchState = { grid, ends, distances: new Map(), turns: new Map(), previous: new Map(), heap: [] };
  const goals = new Set(ends.map((point) => grid.index(point)));
  seed(state, starts);
  while (state.heap.length > 0) {
    const entry = pop(state.heap);
    if (entry === undefined) break;
    if (entry.cost !== state.distances.get(entry.id) || entry.turns !== state.turns.get(entry.id)) continue;
    const at = Math.floor(entry.id / 2);
    if (goals.has(at) && state.previous.has(entry.id)) return restore(entry.id, state.previous, grid.points);
    for (const next of grid.neighbors(at)) relax(state, entry, next);
  }
  return [];
}
