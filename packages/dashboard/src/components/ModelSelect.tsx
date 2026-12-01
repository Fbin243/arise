import { useQuery } from "@tanstack/react-query";
import { ActionLabel } from "./Icon";
import { api } from "../api";
import { asString } from "../json";
import { groupModels } from "../model-options";
import { providerFamily } from "../provider-groups";
import { Dropdown } from "./Dropdown";
import { EmptyState, ErrorState, LoadingIndicator } from "./EmptyState";
import { useMemo } from "react";

export function ModelSelect({ label, value, onChange }: { label: string; value: unknown; onChange: (value: unknown) => void }) {
  const models = useQuery({ queryKey: ["models"], queryFn: api.models });
  const current = asString(value);
  const available = useMemo(() => (models.data?.available ?? []).map((model) => model.ref), [models.data]);
  const options = useMemo(() => {
    const groups = groupModels(available);
    return [
      ...(current === "" || available.includes(current) ? [] : [{ value: current, label: current }]),
      ...groups.flatMap(([provider, refs]) => refs.map((ref) => {
        const source = ref.slice(0, ref.indexOf("/"));
        const name = ref.slice(ref.indexOf("/") + 1);
        return { value: ref, label: source === provider || !ref.includes("/") ? name : `${name} · ${source}`, group: providerFamily(provider).name };
      })),
    ];
  }, [available, current]);
  if (models.isPending) return <LoadingIndicator label="Loading models…" />;
  if (models.error) return <ErrorState message={models.error.message} onRetry={() => void models.refetch()} />;
  return (
    <div className="grid gap-2">
      {models.data?.diagnostics?.map((diagnostic) => <div key={`${diagnostic.provider}:${diagnostic.operation}`} role="status" className="text-xs text-warn">{diagnostic.message} {diagnostic.status ? `HTTP ${diagnostic.status}. ` : ""}<button type="button" className="text-accent hover:underline" onClick={() => void models.refetch()}>Retry</button></div>)}
      <Dropdown label={label} className="w-full" value={current}
        options={options} onChange={onChange} />
      {models.isFetching && <LoadingIndicator label="Refreshing models…" />}
      {available.length === 0 && <EmptyState title="No models available" hint="Connect a provider from Models, then refresh this list."
        action={<button type="button" className="text-xs text-accent hover:underline" onClick={() => void models.refetch()}><ActionLabel icon="refresh" label="Refresh models" showLabel /></button>} />}
    </div>
  );
}
