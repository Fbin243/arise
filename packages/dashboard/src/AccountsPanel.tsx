import { useEffect, useRef, useState } from "react";
import { useDismissLayer } from "./use-dismiss-layer";
import { usePresenceState } from "./components/Presence";
import { Reveal } from "./components/Reveal";
import { Swap } from "./components/Motion";
import { ActionLabel } from "./components/Icon";
import { useQuery } from "@tanstack/react-query";
import { api, type Provider, type ProviderProfile } from "./api";
import { EmptyState, ErrorState, LoadingIndicator, Skeleton } from "./components/EmptyState";
import { FilterBar } from "./components/FilterBar";
import { Pager, usePaging } from "./components/Pager";
import { matchesQuery } from "./filter";
import { CloseButton, FilterSelect } from "./components/Page";
import { ProviderConnection } from "./components/ProviderConnection";
import { ProviderLogo } from "./components/ProviderLogo";
import { ProviderProfiles } from "./components/ProviderProfiles";
import { ModelPrices } from "./components/ModelPrices";
import { button, chip, chipOk, panelHeader, panelTitle, tab, tabOff, tabOn } from "./ui";
import { providerSearchTerms } from "./provider-connections";
import { groupProviders, providerFamily, type ProviderGroup } from "./provider-groups";

type ProviderFilter = "all" | "connected" | "not_connected";
const PROVIDER_FILTERS: readonly ProviderFilter[] = ["all", "connected", "not_connected"];
const PROVIDER_LABELS: Record<ProviderFilter, string> = { all: "All", connected: "Connected", not_connected: "Not connected" };

export function ProviderCard({ provider, onSelect, find }: { provider: Provider; onSelect: () => void; find?: Record<string, string | undefined> }) {
  return (
    <button {...find} type="button" data-nav-item={provider.id} onClick={onSelect} aria-label={`Configure ${provider.name}`}
      className="group flex w-full items-center gap-3 border border-line bg-panel p-4 text-left transition-colors hover:border-accent/60 hover:bg-panel-2">
      <ProviderLogo id={provider.id} name={provider.name} />
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="font-medium wrap-anywhere">{provider.name}</span>
        <span className="font-mono text-xs text-muted wrap-anywhere">{provider.id}</span>
        <span className="text-xs text-muted">{provider.methods.length} connection {provider.methods.length === 1 ? "method" : "methods"}</span>
      </span>
      <span className="grid shrink-0 justify-items-end gap-2">
        <span className={provider.connected ? chipOk : chip}><Swap value={provider.connected ? "Connected" : "Not connected"} /></span>
        <span aria-hidden="true" className="text-muted group-hover:text-accent">↗</span>
      </span>
    </button>
  );
}

function providerText(provider: ProviderGroup): string {
  return `${provider.name}\n${provider.id}\n${provider.methods.length} connection methods\n${provider.connected ? "Connected" : "Not connected"}`;
}

function ProviderList({ providers, onSelect }: { providers: ProviderGroup[]; onSelect: (id: string) => void }) {
  const [text, setText] = useState("");
  const [pf, setPf] = useState<ProviderFilter>("all");
  const provs = providers.filter((p) => matchesQuery(text, p.name, p.id, ...p.members.flatMap((id) => [id, providerSearchTerms(id)])) && (pf === "all" || p.connected === (pf === "connected")));
  const paging = usePaging(provs, "Providers", `${text}|${pf}`, providerText);
  return (
    <div className="grid gap-4 py-4">
      <p className="text-md text-muted">Select a provider to connect or update credentials. Providers and sign-in methods come from Arise's private OpenCode runtime.</p>
      <FilterBar query={text} onQuery={setText} label="Search providers" placeholder="Search providers…" shown={provs.length} total={providers.length}>
        <FilterSelect label="Connection" value={pf} options={PROVIDER_FILTERS} labels={PROVIDER_LABELS} onChange={setPf} />
      </FilterBar>
      {provs.length === 0 && <EmptyState title="No matching providers" />}
      <div ref={paging.findRef} className="grid gap-2">
        {paging.rows.map((provider) => <ProviderCard key={provider.id} provider={provider} find={paging.findProps(provider)} onSelect={() => onSelect(provider.id)} />)}
      </div>
      <Pager {...paging.pager} />
    </div>
  );
}

export function AccountsPanel({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const state = usePresenceState();
  useDismissLayer(state === "open", ref, onClose);
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers, staleTime: 30_000 });
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProviderProfile | undefined>();
  const [view, setView] = useState<"profiles" | "providers" | "prices">("profiles");
  const groups = groupProviders(providers.data ?? []);
  const active = groups.find((provider) => provider.id === selected);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);
  const connected = groups.filter((provider) => provider.connected).length;
  return (
    <dialog ref={ref} aria-labelledby="accounts-title" data-state={state} inert={state === "closed"} onCancel={(e) => {
      e.preventDefault();
      onClose();
    }} className={`fixed inset-y-0 right-0 m-0 ml-auto h-dvh max-h-none ${view === "prices" ? "w-[min(64rem,100%)]" : "w-[min(40rem,100%)]"} max-w-none motion-modal-drawer overflow-y-auto border-0 border-l border-accent/40 bg-bg-2 px-5 pt-0 pb-5 text-fg backdrop:bg-bg/75`}>
      <header className={panelHeader}>
        <div><h2 id="accounts-title" className={`${panelTitle} mt-0`}>Models</h2>
          <div className="mt-1 text-xs text-muted">
            {providers.data && <p>{connected} connected · {groups.length} available</p>}
            {providers.isFetching && providers.data && <LoadingIndicator label="Refreshing providers…" />}
          </div></div>
        <div className="flex items-center gap-2">
          <button type="button" className={button} aria-label="Refresh providers" disabled={providers.isFetching}
            onClick={() => void providers.refetch()}><ActionLabel icon="refresh" label="Refresh providers" /></button>
          <CloseButton label="Close providers" onClick={onClose} />
        </div>
      </header>
      {!active && <nav aria-label="Models views" className="mt-4 grid grid-cols-3 border border-edge bg-panel">
        <button type="button" className={`${tab} min-h-11 ${view === "profiles" ? tabOn : tabOff}`} aria-pressed={view === "profiles"} onClick={() => setView("profiles")}><span className="whitespace-normal">Profiles & usage</span></button>
        <button type="button" className={`${tab} min-h-11 ${view === "providers" ? tabOn : tabOff}`} aria-pressed={view === "providers"} onClick={() => setView("providers")}><span className="whitespace-normal">Browse providers</span></button>
        <button type="button" className={`${tab} min-h-11 ${view === "prices" ? tabOn : tabOff}`} aria-pressed={view === "prices"} onClick={() => setView("prices")}><span className="whitespace-normal">Model prices</span></button>
      </nav>}
      {view === "prices" ? <ModelPrices /> : <>
      <Reveal loading={providers.isPending} fallback={<div className="grid gap-3 py-4">
        <Skeleton rows={4} label="Loading providers…" />
        <p className="text-xs text-muted">Starting the private runtime can take a moment on first launch.</p>
      </div>}>
      {providers.error && <ErrorState message={providers.error.message} onRetry={() => void providers.refetch()} />}
      {providers.data?.length === 0 && <EmptyState title="No providers" hint="The runtime reports no providers to connect." />}
      {active ? <ProviderConnection key={`${active.id}:${editing?.id ?? "new"}`} provider={active} {...(editing ? { profile: editing } : {})}
        onBack={() => { setSelected(null); setEditing(undefined); }}
        onConnected={() => { setSelected(null); setEditing(undefined); setView("profiles"); }} /> : (
        providers.data && (view === "profiles"
          ? <ProviderProfiles providers={groups} onAdd={(id) => { setEditing(undefined); setView("providers"); if (id) setSelected(providerFamily(id).id); }}
            onReauth={(profile) => { setEditing(profile); setSelected(providerFamily(profile.provider).id); }} />
          : <ProviderList providers={groups} onSelect={setSelected} />)
      )}
      </Reveal>
      </>}
    </dialog>
  );
}
