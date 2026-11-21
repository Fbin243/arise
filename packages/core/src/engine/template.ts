export type Vars = Record<string, string>;

const ABSENT = Symbol("absent");
const EXACT = /^\{\{([^{}]+)\}\}$/;

export function stringify(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v === null || v === undefined) return "";
  return JSON.stringify(v);
}

function first(expr: string, vars: Record<string, unknown>): unknown {
  for (const name of expr.split("|")) {
    const value = lookup(name.trim(), vars);
    if (value === undefined || value === null || value === "") continue;
    return value;
  }
  return ABSENT;
}

function lookup(path: string, vars: Record<string, unknown>): unknown {
  if (Object.hasOwn(vars, path)) return vars[path];
  for (let end = path.lastIndexOf("."); end > 0; end = path.lastIndexOf(".", end - 1)) {
    const prefix = path.slice(0, end);
    if (Object.hasOwn(vars, prefix)) return getPath(vars[prefix], path.slice(end + 1));
  }
  return getPath(vars, path);
}

export function renderString(tpl: string, vars: Record<string, unknown>): string {
  return tpl.replace(/\{\{([^{}]+)\}\}/g, (whole, expr: string) => {
    const value = first(expr, vars);
    if (value === ABSENT) return whole;
    const text = stringify(value);
    return text === "" ? whole : text;
  });
}

export function renderDeep(value: unknown, vars: Record<string, unknown>): unknown {
  if (typeof value === "string") {
    const exact = EXACT.exec(value);
    if (exact !== null) {
      const found = first(exact[1] ?? "", vars);
      return found === ABSENT ? value : found;
    }
    return renderString(value, vars);
  }
  if (Array.isArray(value)) return value.map((item) => renderDeep(item, vars));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renderDeep(item, vars)]));
  }
  return value;
}

export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split(".")) {
    if (typeof cur !== "object" || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export function same(actual: unknown, expected: unknown): boolean {
  if (typeof expected === "object" && expected !== null) return JSON.stringify(actual) === JSON.stringify(expected);
  if (actual === undefined || actual === null) return false;
  return stringify(actual) === stringify(expected);
}

export function matches(payload: unknown, match: Record<string, unknown>): boolean {
  return Object.entries(match).every(([key, expected]) => same(getPath(payload, key), expected));
}

export function flatten(payload: Record<string, unknown>, prefix: string): Vars {
  return Object.fromEntries(Object.entries(payload).map(([k, v]) => [`${prefix}${k}`, stringify(v)]));
}

export function renderPaths(tpl: string, view: unknown): string {
  return tpl.replace(/\{\{([^{}]+)\}\}/g, (whole, expr: string) => {
    for (const name of expr.split("|")) {
      const v = stringify(getPath(view, name.trim()));
      if (v !== "") return v;
    }
    return whole;
  });
}

export function renderPathsDeep(value: unknown, view: unknown): unknown {
  if (typeof value === "string") return renderPaths(value, view);
  if (Array.isArray(value)) return value.map((item) => renderPathsDeep(item, view));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renderPathsDeep(item, view)]));
  }
  return value;
}
