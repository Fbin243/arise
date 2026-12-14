import { useQuery } from "@tanstack/react-query";
import { ActionLabel } from "./Icon";
import { api } from "../api";
import { asString } from "../json";
import { modelOptions, selectModel, splitModel, variantOptions } from "../model-selection";
import { Dropdown } from "./Dropdown";
import { EmptyState, ErrorState, LoadingIndicator } from "./EmptyState";
import { useMemo } from "react";

export function ModelSelect({ label, value, onChange }: { label: string; value: unknown; onChange: (value: unknown) => void }) {
  const models = useQuery({ queryKey: ["models"], queryFn: api.models });
  const current = asString(value);
  const { model, variant } = splitModel(current);
  const available = useMemo(() => models.data?.available ?? [], [models.data]);
  const selected = useMemo(() => available.find((entry) => entry.ref === model), [available, model]);
  const catalog = useMemo(() => modelOptions(available), [available]);
  const options = useMemo(() => {
    return [
      { value: "", label: "Inherit default model" },
      ...(model && !selected ? [{ value: model, label: `${model} (unavailable)` }] : []),
      ...catalog,
    ];
  }, [catalog, model, selected]);
  const variants = useMemo(() => variantOptions(selected?.variants ?? [], variant), [selected, variant]);
  if (models.isPending) return <LoadingIndicator label="Loading models…" />;
  if (models.error) return <ErrorState message={models.error.message} onRetry={() => void models.refetch()} />;
  return (
    <div className="grid gap-2">
      <Dropdown label={label} className="w-full" value={model}
        options={options} onChange={(ref) => onChange(ref ? selectModel(ref, variant, available) : undefined)} />
      <Dropdown label={`${label} variant`} className="w-full" value={variant}
        options={variants} disabled={!model || variants.length === 1}
        onChange={(next) => onChange(next ? `${model}#${next}` : model)} />
      <button type="button" aria-label="Refresh models" className="justify-self-start text-xs text-accent hover:underline" disabled={models.isFetching}
        onClick={() => void models.refetch()}><ActionLabel icon="refresh" label="Refresh models" showLabel /></button>
      {models.isFetching && <LoadingIndicator label="Refreshing models…" />}
      {models.data?.errors?.map((error) => <p key={error.provider} role="status" className="text-xs text-warn">{error.provider}: {error.message}</p>)}
      {model && !selected && <p role="status" className="text-xs text-warn">This model is unavailable. Connect its provider or choose another model.</p>}
      {variant && !selected?.variants?.includes(variant) && <p role="status" className="text-xs text-warn">This variant is unavailable. Choose a supported variant or use the default.</p>}
      {available.length === 0 && <EmptyState title="No models available" hint="Connect a provider from Models. This list refreshes after sign-in." />}
    </div>
  );
}
