import { useEffect, useRef, useState } from "react";
import { Dropdown } from "./components/Dropdown";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type OauthAttempt, type Provider } from "./api";
import { RankBadge } from "./components/Badge";
import { EmptyState, ErrorState, Skeleton } from "./components/EmptyState";
import { FilterBar } from "./components/FilterBar";
import { Pager, usePaging } from "./components/Pager";
import { matchesQuery } from "./filter";
import { CloseButton, FilterSelect, Segmented } from "./components/Page";
import { useToast } from "./components/Toast";
import { button, chip, chipOk, errorText, field, ghostButton, inline, muted, panelHeader, panelTitle, primaryButton, row } from "./ui";

export function groupModels(refs: string[]): [string, string[]][] {
  const out = new Map<string, string[]>();
  for (const ref of refs) {
    const provider = ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : "other";
    out.set(provider, [...(out.get(provider) ?? []), ref]);
  }
  return [...out.entries()].sort(([a], [b]) => a.localeCompare(b));
}

type ProviderFilter = "all" | "connected" | "not_connected";
const PROVIDER_FILTERS: readonly ProviderFilter[] = ["all", "connected", "not_connected"];
const PROVIDER_LABELS: Record<ProviderFilter, string> = { all: "All", connected: "Connected", not_connected: "Not connected" };

function ModelRow({
  agent,
  role,
  model,
  overridden,
  draft,
  onDraft,
}: {
  agent: string;
  role: string;
  model: string;
  overridden: boolean;
  draft: string | undefined;
  onDraft: (agent: string, next: string) => void;
}) {
  const models = useQuery({ queryKey: ["models"], queryFn: api.models });
  const shown = draft ?? model;
  const available = models.data?.available ?? [];
  const groups = groupModels(available.map((m) => m.ref));
  return (
    <div className={row}>
      <div className="flex items-center gap-2">
        <RankBadge model={shown} />
        <span className="font-medium">{agent}</span>
        {role !== agent && <span className={muted}>{role}</span>}
        {draft !== undefined && <span className={`${chip} ml-auto`}>unsaved</span>}
        {draft === undefined && overridden && <span className={`${chip} ml-auto`}>override</span>}
      </div>
      <Dropdown
        className="w-full"
        label={`${agent} model`}
        value={shown}
        options={[
          ...(available.some((m) => m.ref === shown) ? [] : [{ value: shown, label: shown }]),
          ...groups.flatMap(([provider, refs]) =>
            refs.map((ref) => ({ value: ref, label: ref.slice(provider.length + 1), group: provider })),
          ),
        ]}
        onChange={(v) => onDraft(agent, v)}
      />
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
  const toast = useToast();
  const saveKey = useMutation({
    mutationFn: () => api.connectKey(provider.id, key),
    onSuccess: () => {
      refresh();
      toast.push("ok", `${provider.name} key saved`);
    },
  });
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
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 font-medium wrap-anywhere">{provider.name}</span>
        <span className={provider.connected ? chipOk : chip}>{provider.connected ? "connected" : "not connected"}</span>
      </div>
      {provider.methods.some((m) => m.kind === "key") && (
        <form
          className={`${inline} flex-wrap`}
          onSubmit={(e) => {
            e.preventDefault();
            if (key !== "") saveKey.mutate();
          }}
        >
          <input
            className={`${field} min-w-0 flex-1`}
            type="password"
            autoComplete="off"
            placeholder={provider.connected ? "Replace API key" : "API key"}
            aria-label={`${provider.name} API key`}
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
        <div className={`${inline} flex-wrap`}>
          <a href={attempt.url} target="_blank" rel="noopener noreferrer">
            Open sign-in page
          </a>
          {attempt.needsCode ? (
            <>
              <input
                className={`${field} min-w-0 flex-1`}
                placeholder="Code"
                aria-label="Sign-in code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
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
  const toast = useToast();
  const ref = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<"models" | "providers">("models");
  const models = useQuery({ queryKey: ["models"], queryFn: api.models });
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const reset = useMutation({
    mutationFn: api.resetModels,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["models"] });
      toast.push("ok", "Agent models reset to config");
    },
  });
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const pending = Object.keys(drafts).length;
  const saveAll = useMutation({
    mutationFn: async () => {
      for (const [agent, next] of Object.entries(drafts)) await api.setModel(agent, next);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["models"] });
      toast.push("ok", `${String(pending)} agent model${pending === 1 ? "" : "s"} saved`);
      setDrafts({});
    },
  });
  const setDraft = (agent: string, next: string) => {
    const current = models.data?.settings.find((x) => x.agent === agent)?.model;
    setDrafts((d) => {
      const rest = Object.fromEntries(Object.entries(d).filter(([key]) => key !== agent));
      return next === current ? rest : { ...rest, [agent]: next };
    });
  };
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);
  const [text, setText] = useState("");
  const [pf, setPf] = useState<ProviderFilter>("all");
  const connected = (providers.data ?? []).filter((p) => p.connected).length;
  const agents = (models.data?.settings ?? []).filter((s) => matchesQuery(text, s.agent, s.role, s.model));
  const provs = (providers.data ?? []).filter(
    (p) => matchesQuery(text, p.name, p.id) && (pf === "all" || p.connected === (pf === "connected")),
  );
  const agentPaging = usePaging(agents, "Agents", text);
  const providerPaging = usePaging(provs, "Providers", `${text}|${pf}`);
  return (
    <dialog
      ref={ref}
      aria-labelledby="accounts-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="fixed inset-y-0 right-0 m-0 ml-auto h-dvh max-h-none w-[min(37.5rem,100%)] max-w-none animate-drawer overflow-y-auto border-0 border-l border-accent/40 bg-bg-2 px-5 pt-0 pb-5 text-fg backdrop:bg-bg/75"
    >
      <header className={panelHeader}>
        <h2 id="accounts-title" className={`${panelTitle} mt-0 min-w-0`}>
          Models and providers
        </h2>
        <CloseButton label="Close models" onClick={onClose} />
      </header>
      <div className="mt-3 mb-2">
        <Segmented
          label="Section"
          value={view}
          onChange={setView}
          options={["models", "providers"] as const}
          labels={{ models: "Agent models", providers: `Providers (${String(connected)} connected)` }}
        />
      </div>
      {view === "models" && (
        <>
          {models.isPending && <Skeleton rows={3} />}
          {models.error && <ErrorState message={models.error.message} onRetry={() => void models.refetch()} />}
          {models.data && models.data.settings.length === 0 && <EmptyState title="No agents" hint="No agent has a model configured yet." />}
          {models.data && models.data.settings.length > 0 && (
            <div className="mb-2">
              <FilterBar
                query={text}
                onQuery={setText}
                label="Search agents"
                placeholder="Search agent, role, model…"
                shown={agents.length}
                total={models.data.settings.length}
              />
            </div>
          )}
          {models.data && models.data.settings.length > 0 && agents.length === 0 && <EmptyState title="No matching agents" />}
          {agentPaging.rows.map((s) => (
            <ModelRow key={s.agent} {...s} draft={drafts[s.agent]} onDraft={setDraft} />
          ))}
          <Pager {...agentPaging.pager} />
          <div className="sticky bottom-0 mt-3 flex flex-wrap items-center gap-2 border-t border-line bg-bg-2 py-3">
            <button type="button" className={primaryButton} disabled={pending === 0 || saveAll.isPending} onClick={() => saveAll.mutate()}>
              {pending === 0 ? "Save changes" : `Save changes (${String(pending)})`}
            </button>
            <button type="button" className={ghostButton} disabled={pending === 0} onClick={() => setDrafts({})}>
              Discard
            </button>
            <button type="button" className={`${ghostButton} ml-auto`} disabled={reset.isPending} onClick={() => reset.mutate()}>
              Reset all to config
            </button>
          </div>
          {saveAll.error && <div className={errorText}>{saveAll.error.message}</div>}
          {reset.error && <div className={errorText}>{reset.error.message}</div>}
        </>
      )}
      {view === "providers" && (
        <>
          {providers.isPending && <Skeleton rows={3} />}
          {providers.error && <ErrorState message={providers.error.message} onRetry={() => void providers.refetch()} />}
          {providers.data && providers.data.length === 0 && (
            <EmptyState title="No providers" hint="The runtime reports no providers to connect." />
          )}
          {providers.data && providers.data.length > 0 && (
            <div className="mb-2">
              <FilterBar
                query={text}
                onQuery={setText}
                label="Search providers"
                placeholder="Search providers…"
                shown={provs.length}
                total={providers.data.length}
              >
                <FilterSelect label="Connection" value={pf} options={PROVIDER_FILTERS} labels={PROVIDER_LABELS} onChange={setPf} />
              </FilterBar>
            </div>
          )}
          {providers.data && providers.data.length > 0 && provs.length === 0 && <EmptyState title="No matching providers" />}
          {providerPaging.rows.map((p) => (
            <ProviderRow key={p.id} provider={p} />
          ))}
          <Pager {...providerPaging.pager} />
        </>
      )}
    </dialog>
  );
}
