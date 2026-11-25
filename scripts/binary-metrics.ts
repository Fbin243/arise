export interface Budgets {
  startupMs: number;
  rssMb: number;
  binaryMb: number;
}

export interface Metrics {
  startupMs: number;
  rssMb: number;
  binaryMb: number;
}

const MB = 1024 * 1024;

export function bytesToMb(bytes: number): number {
  return bytes / MB;
}

export function parseRssKb(output: string): number {
  const value = Number.parseInt(output.trim(), 10);
  if (Number.isNaN(value)) throw new Error(`cannot parse rss from "${output.trim()}"`);
  return value;
}

export function checkBudgets(metrics: Metrics, budgets: Budgets): string[] {
  const rows: [string, number, number, string][] = [
    ["startup", metrics.startupMs, budgets.startupMs, "ms"],
    ["rss", metrics.rssMb, budgets.rssMb, "MB"],
    ["binary size", metrics.binaryMb, budgets.binaryMb, "MB"],
  ];
  return rows.flatMap(([name, value, limit, unit]) =>
    value > limit ? [`${name} ${value.toFixed(1)}${unit} exceeds the budget of ${String(limit)}${unit}`] : [],
  );
}

export function readBudgets(raw: string): Budgets {
  const data: unknown = JSON.parse(raw);
  if (typeof data !== "object" || data === null) throw new Error("budget file must be an object");
  const read = (key: string): number => {
    const value = Object.entries(data).find(([name]) => name === key)?.[1];
    if (typeof value !== "number") throw new Error(`budget ${key} must be a number`);
    return value;
  };
  return { startupMs: read("startupMs"), rssMb: read("rssMb"), binaryMb: read("binaryMb") };
}
