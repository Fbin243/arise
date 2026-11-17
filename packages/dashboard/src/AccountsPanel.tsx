import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type OauthAttempt, type Provider } from "./api";
import {
  button,
  chip,
  chipOk,
  errorText,
  field,
  ghostButton,
  inline,
  muted,
  panel,
  panelHeader,
  panelTitle,
  primaryButton,
  row,
  sectionTitle,
} from "./ui";

function ModelRow({ agent, role, model, overridden }: { agent: string; role: string; model: string; overridden: boolean }) {
  const qc = useQueryClient();
  const models = useQuery({ queryKey: ["models"], queryFn: api.models });
  const change = useMutation({
    mutationFn: (next: string) => api.setModel(agent, next),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["models"] }),
  });
  const available = models.data?.available ?? [];
  return (
    <div className={row}>
      <div>
        <b>{agent}</b> <span className={muted}>{role}</span>
        {overridden && <span className={`${chip} ml-2`}>override</span>}
      </div>
      <select className={field} value={model} onChange={(e) => change.mutate(e.target.value)}>
        {!available.some((m) => m.ref === model) && <option value={model}>{model}</option>}
        {available.map((m) => (
          <option key={m.ref} value={m.ref}>
            {m.ref}
          </option>
        ))}
      </select>
      {change.error && <div className={errorText}>{change.error.message}</div>}
    </div>
  );
}

function ProviderRow({ provider }: { provider: Provider }) {
  const qc = useQueryClient();
  const [key, setKey] = useState("");
  const [attempt, setAttempt] = useState<OauthAttempt | null>(null);
  const [code, setCode] = useState("");
  const refresh = () => {
    setKey("");
    setCode("");
    setAttempt(null);
    void qc.invalidateQueries({ queryKey: ["providers"] });
    void qc.invalidateQueries({ queryKey: ["models"] });
  };
  const saveKey = useMutation({ mutationFn: () => api.connectKey(provider.id, key), onSuccess: refresh });
  const oauth = provider.methods.find((m) => m.kind === "oauth");
  const start = useMutation({
    mutationFn: () => api.startOauth(provider.id, oauth?.id ?? ""),
    onSuccess: (a) => {
      setAttempt(a);
      window.open(a.url, "_blank", "noopener");
    },
  });
  const finish = useMutation({
    mutationFn: () => api.completeOauth(provider.id, attempt?.attemptId ?? "", code),
    onSuccess: refresh,
  });
  const check = useMutation({
    mutationFn: () => api.oauthStatus(provider.id, attempt?.attemptId ?? ""),
    onSuccess: (s) => s.status === "complete" && refresh(),
  });
  const error = saveKey.error ?? start.error ?? finish.error ?? check.error;
  return (
    <div className={row}>
      <div className="flex items-center justify-between">
        <b>{provider.name}</b>
        <span className={provider.connected ? chipOk : chip}>{provider.connected ? "connected" : "not connected"}</span>
      </div>
      {provider.methods.some((m) => m.kind === "key") && (
        <form
          className={inline}
          onSubmit={(e) => {
            e.preventDefault();
            if (key !== "") saveKey.mutate();
          }}
        >
          <input
            className={`${field} flex-1`}
            type="password"
            autoComplete="off"
            placeholder="API key"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <button type="submit" className={primaryButton} disabled={key === "" || saveKey.isPending}>
            Save key
          </button>
        </form>
      )}
      {oauth && !attempt && (
        <button type="button" className={button} onClick={() => start.mutate()} disabled={start.isPending}>
          Sign in with {oauth.label}
        </button>
      )}
      {attempt && (
        <div className={inline}>
          <a href={attempt.url} target="_blank" rel="noopener noreferrer">
            Open sign-in page
          </a>
          {attempt.needsCode ? (
            <>
              <input className={`${field} flex-1`} placeholder="Code" value={code} onChange={(e) => setCode(e.target.value)} />
              <button type="button" className={primaryButton} disabled={code === ""} onClick={() => finish.mutate()}>
                Complete
              </button>
            </>
          ) : (
            <button type="button" className={button} onClick={() => check.mutate()}>
              I signed in
            </button>
          )}
        </div>
      )}
      {error && <div className={errorText}>{error.message}</div>}
    </div>
  );
}

export function AccountsPanel({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const models = useQuery({ queryKey: ["models"], queryFn: api.models });
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const reset = useMutation({ mutationFn: api.resetModels, onSuccess: () => qc.invalidateQueries({ queryKey: ["models"] }) });
  return (
    <aside className={panel}>
      <header className={panelHeader}>
        <h2 className={panelTitle}>Models & providers</h2>
        <button type="button" className={ghostButton} onClick={onClose}>
          Close
        </button>
      </header>
      <h3 className={sectionTitle}>Agent models</h3>
      {(models.data?.settings ?? []).map((s) => (
        <ModelRow key={s.agent} {...s} />
      ))}
      <button type="button" className={ghostButton} onClick={() => reset.mutate()}>
        Reset to config
      </button>
      <h3 className={sectionTitle}>Providers</h3>
      {(providers.data ?? []).map((p) => (
        <ProviderRow key={p.id} provider={p} />
      ))}
    </aside>
  );
}
