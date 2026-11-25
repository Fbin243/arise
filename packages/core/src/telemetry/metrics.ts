export type MetricLabels = Readonly<Record<string, string>>;
export type MetricKind = "counter" | "gauge" | "histogram";

export interface MetricSample {
  name: string;
  labels: Record<string, string>;
  value: number;
}

export interface MetricFamily {
  name: string;
  help: string;
  kind: MetricKind;
  samples: MetricSample[];
}

export interface CounterDef {
  kind: "counter";
  name: string;
  help: string;
}

export interface HistogramDef {
  kind: "histogram";
  name: string;
  help: string;
  buckets: readonly number[];
}

const SECONDS = [0.01, 0.05, 0.1, 0.5, 1, 5, 15, 60, 300, 1800] as const;

export const METRICS = {
  jobs: { kind: "counter", name: "arise_jobs_total", help: "Jobs executed, by kind and outcome (ok, retry, failed)." },
  jobRun: { kind: "histogram", name: "arise_job_run_seconds", help: "Time a job handler ran.", buckets: SECONDS },
  jobWait: {
    kind: "histogram",
    name: "arise_job_wait_seconds",
    help: "Time a job waited between being due and being claimed.",
    buckets: SECONDS,
  },
  stepRetries: {
    kind: "counter",
    name: "arise_step_retries_total",
    help: "Step failures that led to a retry or a quota pause, by StepError kind.",
  },
  triggerSuppressed: {
    kind: "counter",
    name: "arise_trigger_suppressed_total",
    help: "Trigger firings dropped, by trigger and reason (dedupe, rate_limit).",
  },
  routes: {
    kind: "counter",
    name: "arise_routes_total",
    help: "Request resolutions, by route, tier (explicit, channel, static, script, llm) and outcome (routed, rejected).",
  },
  guardrailBlocks: {
    kind: "counter",
    name: "arise_guardrail_blocks_total",
    help: "Guardrail decisions that blocked work, by guardrail and point.",
  },
} as const satisfies Record<string, CounterDef | HistogramDef>;

interface Series {
  labels: Record<string, string>;
  value: number;
  buckets: number[];
  sum: number;
}

interface Family {
  def: CounterDef | HistogramDef;
  series: Map<string, Series>;
}

function keyOf(labels: MetricLabels): string {
  return JSON.stringify(Object.entries(labels).sort(([a], [b]) => a.localeCompare(b)));
}

function sorted(labels: MetricLabels): Record<string, string> {
  return Object.fromEntries(Object.entries(labels).sort(([a], [b]) => a.localeCompare(b)));
}

export class Metrics {
  private readonly families = new Map<string, Family>();

  count(def: CounterDef, labels: MetricLabels, by = 1): void {
    this.series(def, labels).value += by;
  }

  observe(def: HistogramDef, labels: MetricLabels, value: number): void {
    const s = this.series(def, labels);
    s.sum += value;
    s.value += 1;
    def.buckets.forEach((le, i) => {
      if (value <= le) s.buckets[i] = (s.buckets[i] ?? 0) + 1;
    });
  }

  snapshot(): MetricFamily[] {
    return [...this.families.values()].map((f) => (f.def.kind === "counter" ? counterFamily(f, f.def) : histogramFamily(f, f.def)));
  }

  private series(def: CounterDef | HistogramDef, labels: MetricLabels): Series {
    let family = this.families.get(def.name);
    if (family === undefined) {
      family = { def, series: new Map() };
      this.families.set(def.name, family);
    }
    const key = keyOf(labels);
    let series = family.series.get(key);
    if (series === undefined) {
      series = { labels: sorted(labels), value: 0, buckets: def.kind === "histogram" ? def.buckets.map(() => 0) : [], sum: 0 };
      family.series.set(key, series);
    }
    return series;
  }
}

function counterFamily(f: Family, def: CounterDef): MetricFamily {
  return {
    name: def.name,
    help: def.help,
    kind: "counter",
    samples: [...f.series.values()].map((s) => ({ name: def.name, labels: s.labels, value: s.value })),
  };
}

function histogramFamily(f: Family, def: HistogramDef): MetricFamily {
  const samples = [...f.series.values()].flatMap((s) => [
    ...def.buckets.map((le, i) => ({ name: `${def.name}_bucket`, labels: { ...s.labels, le: String(le) }, value: s.buckets[i] ?? 0 })),
    { name: `${def.name}_bucket`, labels: { ...s.labels, le: "+Inf" }, value: s.value },
    { name: `${def.name}_sum`, labels: s.labels, value: s.sum },
    { name: `${def.name}_count`, labels: s.labels, value: s.value },
  ]);
  return { name: def.name, help: def.help, kind: "histogram", samples };
}
