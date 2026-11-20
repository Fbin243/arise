import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { EntryDetail, EntryView, RegistryKind } from "../api-types";
import type { FieldSpec } from "../fields";
import { navigate, type Tab } from "../router";
import { useScope } from "../scope";
import { EmptyState, ErrorState, ProblemList, Skeleton, WarningList } from "./EmptyState";
import { PageTitle } from "./Page";
import { RegistryEditor, type EditorContext, type Template } from "./RegistryEditor";
import { RegistryList, type Facet } from "./RegistryList";

export interface RegistryConfig {
  tab: Tab;
  kind: RegistryKind;
  title: string;
  noun: string;
  fields: FieldSpec[] | null;
  template: Template;
  describe?: (entry: EntryView) => string;
  mark?: (entry: EntryView) => ReactNode;
  facet?: Facet;
  above?: (entry: EntryDetail, ctx: EditorContext) => ReactNode;
  below?: (entry: EntryDetail) => ReactNode;
}

export function RegistryDetail({ config, id, onDeleted }: { config: RegistryConfig; id: string; onDeleted: () => void }) {
  const { scope } = useScope();
  const query = useQuery({
    queryKey: ["registry", "get", config.kind, id, scope.repo],
    queryFn: () => api.registryGet(config.kind, id, scope.repo),
  });
  if (query.error) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  if (!query.data) return <Skeleton rows={6} />;
  return (
    <RegistryEditor
      key={`${id}:${scope.repo ?? "none"}`}
      kind={config.kind}
      noun={config.noun}
      entry={query.data}
      fields={config.fields}
      template={config.template}
      above={config.above}
      below={config.below}
      onSaved={(saved) => navigate(config.tab, saved)}
      onDeleted={onDeleted}
    />
  );
}

export function RegistryPage({ config, selected, actions }: { config: RegistryConfig; selected: string | null; actions?: ReactNode }) {
  const { scope } = useScope();
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ["registry", "list", config.kind, scope.repo],
    queryFn: () => api.registryList(config.kind, scope.repo),
  });
  const select = (id: string) => {
    setCreating(false);
    navigate(config.tab, id);
  };
  const showNew = creating && selected === null;
  return (
    <div className="flex flex-col gap-4">
      <PageTitle title={config.title} actions={actions} />
      {list.error && <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />}
      {list.data && <ProblemList problems={list.data.problems ?? []} />}
      {list.data && <WarningList warnings={list.data.warnings ?? []} />}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        <RegistryList
          title={config.title}
          noun={config.noun}
          items={list.data?.items}
          loading={list.isPending}
          selected={showNew ? null : selected}
          describe={config.describe}
          mark={config.mark}
          facet={config.facet}
          onSelect={select}
          onNew={() => {
            setCreating(true);
            navigate(config.tab);
          }}
        />
        <div className="min-w-0">
          {showNew && (
            <RegistryEditor
              key="new"
              kind={config.kind}
              noun={config.noun}
              entry={null}
              fields={config.fields}
              template={config.template}
              onSaved={(id) => {
                setCreating(false);
                navigate(config.tab, id);
              }}
              onDeleted={() => setCreating(false)}
            />
          )}
          {!showNew && selected !== null && (
            <RegistryDetail key={selected} config={config} id={selected} onDeleted={() => navigate(config.tab)} />
          )}
          {!showNew && selected === null && (list.data?.items.length ?? 0) > 0 && <EmptyState title={`No ${config.noun} selected`} />}
        </div>
      </div>
    </div>
  );
}
