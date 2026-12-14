import type { Model } from "./api";
import { groupModels } from "./model-options";
import { providerFamily } from "./provider-groups";

export function splitModel(value: string): { model: string; variant: string } {
  const index = value.lastIndexOf("#");
  return index < 0 ? { model: value, variant: "" } : { model: value.slice(0, index), variant: value.slice(index + 1) };
}

export function modelOptions(models: Model[]) {
  const entries = new Map(models.map((model) => [model.ref, model]));
  return groupModels([...entries.keys()]).flatMap(([provider, refs]) => refs.map((ref) => {
    const source = ref.slice(0, ref.indexOf("/"));
    const name = entries.get(ref)?.name ?? ref.slice(ref.indexOf("/") + 1);
    return {
      value: ref,
      label: source === provider || !ref.includes("/") ? name : `${name} · ${source}`,
      group: providerFamily(provider).name,
    };
  }));
}

export function variantOptions(variants: readonly string[], current: string) {
  return [
    { value: "", label: "Default variant" },
    ...[...new Set(variants)].map((variant) => ({ value: variant, label: variant })),
    ...(current && !variants.includes(current) ? [{ value: current, label: `${current} (unavailable)` }] : []),
  ];
}

export function selectModel(ref: string, variant: string, models: Model[]): string {
  return variant && models.find((model) => model.ref === ref)?.variants?.includes(variant) ? `${ref}#${variant}` : ref;
}
