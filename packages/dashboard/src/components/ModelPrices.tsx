import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { basePrice, catalogModels, priceSearch, formatPrice, type ModelPrice, type PriceModel, type PriceSort } from "../model-prices";
import { button, chip, hint, label } from "../ui";
import { EmptyState, ErrorState, LoadingIndicator } from "./EmptyState";
import { FilterBar } from "./FilterBar";
import { ActionLabel } from "./Icon";
import { FilterSelect } from "./Page";
import { Pager, usePaging } from "./Pager";
import { ProviderLogo } from "./ProviderLogo";
import type { FindRow } from "../paging-find";

const SORTS: readonly PriceSort[] = ["release", "name", "input", "output"];
const SORT_LABELS: Record<PriceSort, string> = { release: "Newest release", name: "Model name", input: "Lowest input price", output: "Lowest output price" };
const COLUMNS = ["Input / Output", "Cache read / Write", "Release date"];
const GRID = "md:grid md:grid-cols-[minmax(0,2fr)_repeat(2,minmax(0,1.5fr))_minmax(0,1fr)] md:items-center md:gap-3";

function PriceValues({ price }: { price: ModelPrice | undefined }) {
  const pairs = [
    { name: COLUMNS[0], left: price?.input, right: price?.output },
    { name: COLUMNS[1], left: price?.cache.read, right: price?.cache.write },
  ];
  return (
    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 md:contents">
      {pairs.map(({ name, left, right }) => (
        <div key={name} className="min-w-0 md:text-right">
          <dt className="mb-1 text-xs text-muted md:sr-only">{name}</dt>
          <dd className="m-0 flex flex-wrap items-baseline gap-x-1 font-mono text-sm tabular-nums md:justify-end">
            <span className={left === undefined ? "text-muted" : "text-fg"}>{formatPrice(left)}</span>
            <span className="text-muted"> / </span>
            <span className={right === undefined ? "text-muted" : "text-fg"}>{formatPrice(right)}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function priceText(model: PriceModel): string {
  return [model.name, model.ref, model.releaseDate ?? "-", ...(model.prices ?? []).flatMap((price) => [
    formatPrice(price.input), formatPrice(price.output), formatPrice(price.cache.read), formatPrice(price.cache.write),
    price.tier ? `Context > ${price.tier.size.toLocaleString("en-US")} tokens` : "",
  ])].join("\n");
}

function PriceRow({ model, find }: { model: PriceModel; find: FindRow }) {
  const tiers = model.prices?.filter((price) => price.tier !== undefined) ?? [];
  return (
    <li {...find} className="min-w-0 border-t border-line px-4 py-4 transition-colors hover:bg-panel-2">
      <div className={GRID}>
        <div className="flex min-w-0 items-center gap-3">
          <ProviderLogo id={model.provider} name={model.provider} compact />
          <div className="min-w-0">
            <h4 className="text-md font-medium wrap-anywhere">{model.name}</h4>
            <p className="mt-1 font-mono text-xs wrap-anywhere text-muted">{model.ref}</p>
          </div>
        </div>
        <PriceValues price={basePrice(model)} />
        <dl aria-label="Release date" className="mt-3 min-w-0 md:mt-0 md:text-right">
          <dt className="mb-1 text-xs text-muted md:sr-only">Release date</dt>
          <dd className="m-0 font-mono text-sm tabular-nums text-muted">{model.releaseDate
            ? <time dateTime={model.releaseDate}>{model.releaseDate}</time>
            : "-"}</dd>
        </dl>
      </div>
      {tiers.length > 0 && <details className="mt-3">
        <summary className="min-h-11 cursor-pointer content-center text-xs text-accent hover:underline">Context-based pricing · {tiers.length} {tiers.length === 1 ? "tier" : "tiers"}</summary>
        <div className="grid gap-4 border-t border-line pt-3">
          {tiers.map((price, index) => <div key={`${price.tier?.size}:${index}`} className={GRID}>
            <p className="text-xs text-muted">Context &gt; {price.tier?.size.toLocaleString("en-US")} tokens</p>
            <PriceValues price={price} />
          </div>)}
        </div>
      </details>}
    </li>
  );
}

function PriceCatalog({ models }: { models: PriceModel[] }) {
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState("");
  const [sort, setSort] = useState<PriceSort>("release");
  const providers = useMemo(() => [...new Set(models.map((model) => model.provider))].sort(), [models]);
  const search = useMemo(() => priceSearch(models, sort), [models, sort]);
  const filtered = useMemo(() => search(query, provider), [search, query, provider]);
  const paging = usePaging(filtered, "Model prices", `${query}|${provider}|${sort}`, priceText);
  return (
    <div className="grid min-w-0 gap-4">
      <FilterBar query={query} onQuery={setQuery} label="Search model prices" placeholder="Search models or providers…" shown={filtered.length} total={models.length}>
        <FilterSelect label="Provider" value={provider} options={["", ...providers]} labels={Object.fromEntries([["", "All providers"], ...providers.map((id) => [id, id])])} onChange={setProvider} />
        <FilterSelect label="Sort" value={sort} options={SORTS} labels={SORT_LABELS} onChange={setSort} />
      </FilterBar>
      {filtered.length === 0 ? <EmptyState title={models.length === 0 ? "No saved model prices" : "No matching models"}
        hint={models.length === 0 ? "No models.dev pricing snapshot has been saved in this daemon’s database." : "Try another search or provider."}
        {...(models.length > 0 ? { action: <button type="button" className={button} onClick={() => { setQuery(""); setProvider(""); }}>Clear filters</button> } : {})} /> : (
        <div className="min-w-0 border border-line bg-panel">
          <div aria-hidden="true" className={`${GRID} hidden bg-panel-2 px-4 py-3`}>
            <span className={label}>Model</span>
            {COLUMNS.map((name) => <span key={name} className={`${label} text-right`}>{name}</span>)}
          </div>
          <ul ref={paging.findRef} aria-label="Model prices" className="m-0 list-none p-0">{paging.rows.map((model) => <PriceRow key={model.ref} model={model} find={paging.findProps(model)} />)}</ul>
        </div>
      )}
      <Pager {...paging.pager} />
    </div>
  );
}

export function ModelPrices() {
  const catalog = useQuery({ queryKey: ["model-prices"], queryFn: api.modelPrices, staleTime: 30_000 });
  const models = useMemo(() => catalogModels(catalog.data?.rates ?? []), [catalog.data]);
  return (
    <section aria-labelledby="model-prices-title" className="grid min-w-0 gap-5 py-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h3 id="model-prices-title" className="font-display text-xl font-semibold">Model prices</h3><span className={chip}>USD / 1M tokens</span></div>
          <p className="mt-2 max-w-prose text-sm text-muted">All models.dev token rates saved in this daemon’s database, including providers not enabled in the runtime.</p>
          {catalog.data?.fetchedAt !== null && catalog.data?.fetchedAt !== undefined && <p className={hint}>
            Snapshot saved <time dateTime={new Date(catalog.data.fetchedAt).toISOString()}>{new Date(catalog.data.fetchedAt).toLocaleString()}</time>
          </p>}
        </div>
        <button type="button" className={button} disabled={catalog.isFetching} onClick={() => void catalog.refetch()}><ActionLabel icon="refresh" label="Refresh prices" showLabel /></button>
      </div>
      {catalog.isPending && <LoadingIndicator label="Loading model prices…" />}
      {catalog.error && <ErrorState message={catalog.error.message} onRetry={() => void catalog.refetch()} />}
      {catalog.isFetching && catalog.data && <LoadingIndicator label="Refreshing prices…" />}
      {catalog.data && <PriceCatalog models={models} />}
      <p className={`${hint} border-t border-line pt-3`}>Source: models.dev · saved database snapshot, not your bill. Refresh reloads the saved snapshot without downloading prices. Subscription usage, discounts and context tiers may affect charges. A dash (-) means no data was reported, not a zero price.</p>
    </section>
  );
}
