import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { EntryView } from "../apiTypes";
import { asRecord, asString, isRecord } from "../json";
import { useScope } from "../scope";
import { button, field, fieldLabel, label, surface } from "../ui";
import { useToast } from "./Toast";

interface ParamSpec {
  name: string;
  description: string;
  required: boolean;
  fallback: string;
}

export function paramsOf(entry: EntryView): ParamSpec[] {
  const raw = asRecord(entry.value).params;
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((p) => ({
    name: asString(p.name),
    description: asString(p.description),
    required: p.required === true,
    fallback: asString(p.default),
  }));
}

function ParamField({ spec, value, onChange }: { spec: ParamSpec; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className={fieldLabel}>
        {spec.name}
        {spec.required ? " *" : ""}
      </span>
      <input
        className={`${field} font-mono`}
        value={value}
        placeholder={spec.fallback === "" ? spec.description : spec.fallback}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function pickParams(specs: ParamSpec[], values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of specs) {
    const v = (values[s.name] ?? "").trim();
    if (v !== "") out[s.name] = v;
  }
  return out;
}

export function WatchStartForm() {
  const { scope } = useScope();
  const qc = useQueryClient();
  const toast = useToast();
  const defs = useQuery({
    queryKey: ["registry", "list", "watchers", scope.repo],
    queryFn: () => api.registryList("watchers", scope.repo),
  });
  const usable = (defs.data?.items ?? []).filter((e) => e.enabled);
  const [picked, setPicked] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [ttl, setTtl] = useState("");
  const [every, setEvery] = useState("");
  const [quest, setQuest] = useState("");
  const [session, setSession] = useState("");
  const current = usable.find((e) => e.id === picked) ?? usable[0];
  const specs = current === undefined ? [] : paramsOf(current);
  const start = useMutation({
    mutationFn: () => {
      const ttlMin = Number(ttl);
      return api.addWatch({
        watcher: current?.id ?? "",
        params: pickParams(specs, values),
        ...(ttl !== "" && ttlMin > 0 ? { ttlMin } : {}),
        ...(every.trim() === "" ? {} : { every: every.trim() }),
        ...(quest.trim() === "" ? {} : { quest: quest.trim() }),
        ...(session.trim() === "" ? {} : { session: session.trim() }),
      });
    },
    onSuccess: (r) => {
      toast.push("ok", r.created ? `Watch ${r.watch.short} started` : `Watch ${r.watch.short} refreshed`);
      void qc.invalidateQueries({ queryKey: ["watches"] });
    },
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  if (usable.length === 0) return null;
  return (
    <section className={`${surface} mb-6 flex flex-col gap-3 p-4`}>
      <h2 className={label}>Start a watch</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
        <label className="flex flex-col gap-1">
          <span className={fieldLabel}>watcher</span>
          <select
            className={`${field} font-mono`}
            value={current?.id ?? ""}
            onChange={(e) => {
              setPicked(e.target.value);
              setValues({});
            }}
          >
            {usable.map((e) => (
              <option key={e.id} value={e.id}>
                {e.id}
              </option>
            ))}
          </select>
        </label>
        {specs.map((s) => (
          <ParamField
            key={`${current?.id ?? ""}:${s.name}`}
            spec={s}
            value={values[s.name] ?? ""}
            onChange={(v) => setValues({ ...values, [s.name]: v })}
          />
        ))}
        <label className="flex flex-col gap-1">
          <span className={fieldLabel}>ttl (minutes)</span>
          <input
            className={`${field} font-mono`}
            value={ttl}
            placeholder={String(asRecord(current?.value).ttlMin ?? 120)}
            onChange={(e) => setTtl(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={fieldLabel}>poll every</span>
          <input
            className={`${field} font-mono`}
            value={every}
            placeholder={asString(asRecord(current?.value).every, "1m")}
            onChange={(e) => setEvery(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={fieldLabel}>bind to quest (optional)</span>
          <input className={`${field} font-mono`} value={quest} placeholder="quest id" onChange={(e) => setQuest(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={fieldLabel}>bind to OpenCode session (optional)</span>
          <input className={`${field} font-mono`} value={session} placeholder="ses_..." onChange={(e) => setSession(e.target.value)} />
        </label>
      </div>
      <div>
        <button type="button" className={button} disabled={start.isPending || current === undefined} onClick={() => start.mutate()}>
          Start watch
        </button>
      </div>
    </section>
  );
}
