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

export async function checkSmokeBudgets(
  measure: (sample: number) => Promise<Metrics>,
  budgets: Budgets,
  confirm: { startup: boolean; rss: boolean },
): Promise<string[]> {
  const first = await measure(1);
  const problems = checkBudgets(first, budgets);
  const confirmStartup = confirm.startup && first.startupMs > budgets.startupMs;
  const confirmRss = confirm.rss && first.rssMb > budgets.rssMb;
  if (problems.length !== 1 || !(confirmStartup || confirmRss)) return problems;
  for (const sample of [2, 3]) {
    const confirmation = checkBudgets(await measure(sample), budgets);
    if (confirmation.length > 0) return confirmation;
  }
  return [];
}

export function overrideBudgets(budgets: Budgets, overrides: Partial<Record<keyof Budgets, string | undefined>>): Budgets {
  const pick = (key: keyof Budgets): number => {
    const raw = overrides[key];
    if (raw === undefined) return budgets[key];
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`budget override ${key} must be a positive number`);
    return value;
  };
  return { startupMs: pick("startupMs"), rssMb: pick("rssMb"), binaryMb: pick("binaryMb") };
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
