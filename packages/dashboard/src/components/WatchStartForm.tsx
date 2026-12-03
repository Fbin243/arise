import { useState } from "react";
import { ActionLabel } from "./Icon";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { WatcherDefView } from "../api";
import { asRecord, asString, isRecord } from "../json";
import { button, field, fieldLabel, ghostButton } from "../ui";
import { useToast } from "./Toast";
import { useLiveQuery, useProtectDraft } from "../refresh-guard";

interface ParamSpec {
  name: string;
  description: string;
  required: boolean;
  fallback: string;
}

export function paramsOf(entry: WatcherDefView): ParamSpec[] {
  const raw = asRecord(entry.value)["params"];
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((p) => ({
    name: asString(p["name"]),
    description: asString(p["description"]),
    required: p["required"] === true,
    fallback: asString(p["default"]),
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

export function WatchStartForm({ watcherId, onDone }: { watcherId: string; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const defs = useLiveQuery({ queryKey: ["watchers"], queryFn: api.watcherDefs });
  const current = (defs.data?.items ?? []).find((e) => e.id === watcherId);
  const [values, setValues] = useState<Record<string, string>>({});
  const [ttl, setTtl] = useState("");
  const [every, setEvery] = useState("");
  const [quest, setQuest] = useState("");
  const [session, setSession] = useState("");
  const specs = current === undefined ? [] : paramsOf(current);
  const start = useMutation({
    mutationFn: () => {
      const ttlMin = Number(ttl);
      return api.addWatch({
        watcher: watcherId,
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
      onDone();
    },
    onError: (err) => toast.push("error", problemsOf(err).join("; ")),
  });
  const dirty = [ttl, every, quest, session, ...Object.values(values)].some((value) => value !== "");
  useProtectDraft(dirty, start.isPending, onDone);
  if (current === undefined) return null;
  return (
    <div data-refresh-editor="" className="flex flex-col gap-3 border-t border-line pt-3">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
        {specs.map((s) => (
          <ParamField key={s.name} spec={s} value={values[s.name] ?? ""} onChange={(v) => setValues({ ...values, [s.name]: v })} />
        ))}
        <label className="flex flex-col gap-1">
          <span className={fieldLabel}>ttl (minutes)</span>
          <input
            className={`${field} font-mono`}
            value={ttl}
            placeholder={String(asRecord(current.value)["ttlMin"] ?? 120)}
            onChange={(e) => setTtl(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={fieldLabel}>poll every</span>
          <input
            className={`${field} font-mono`}
            value={every}
            placeholder={asString(asRecord(current.value)["every"], "1m")}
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
      <div className="flex gap-2">
        <button type="button" className={button} disabled={start.isPending} onClick={() => start.mutate()}>
          <ActionLabel icon="play" label="Start watch" showLabel />
        </button>
        <button type="button" className={ghostButton} onClick={onDone}>
          <ActionLabel icon="close" label="Cancel" />
        </button>
      </div>
    </div>
  );
}
