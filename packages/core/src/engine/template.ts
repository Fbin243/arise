export type Vars = Record<string, string>;

export function stringify(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v === null || v === undefined) return "";
  return JSON.stringify(v);
}

export function renderString(tpl: string, vars: Vars): string {
  return tpl.replace(/\{\{([^{}]+)\}\}/g, (whole, expr: string) => {
    for (const name of expr.split("|")) {
      const v = vars[name.trim()];
      if (v !== undefined && v !== "") return v;
    }
    return whole;
  });
}

export function renderDeep(value: unknown, vars: Vars): unknown {
  if (typeof value === "string") return renderString(value, vars);
  if (Array.isArray(value)) return value.map((v) => renderDeep(v, vars));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, renderDeep(v, vars)]));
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
  if (Array.isArray(value)) return value.map((v) => renderPathsDeep(v, view));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, renderPathsDeep(v, view)]));
  }
  return value;
}
