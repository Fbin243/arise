import { useState, type ReactNode } from "react";
import { api } from "../api";
import type { EntryDetail, EntryView, RegistryKind } from "../api";
import type { FieldSpec } from "../fields";
import { navigate, type Tab } from "../router";
import { useScope } from "../scope";
import { EmptyState, ErrorState, ProblemList, Skeleton, WarningList } from "./EmptyState";
import { PageLayout, PageTitle } from "./Page";
import { RegistryEditor, type EditorContext, type Template } from "./RegistryEditor";
import { RegistryList } from "./RegistryList";
import { Reveal } from "./Reveal";
import { RefreshBoundary, useLiveQuery } from "../refresh-guard";

export interface RegistryConfig {
  tab: Tab;
  kind: RegistryKind;
  title: string;
  noun: string;
  fields: FieldSpec[] | null;
  template: Template;
  describe?: (entry: EntryView) => string;
  mark?: (entry: EntryView) => ReactNode;
  seed?: (template: Template) => Template;
  compact?: boolean;
  above?: (entry: EntryDetail, ctx: EditorContext) => ReactNode;
  below?: (entry: EntryDetail) => ReactNode;
}

export function RegistryDetail({ config, id, onDeleted }: { config: RegistryConfig; id: string; onDeleted: () => void }) {
  const { scope } = useScope();
  const query = useLiveQuery({
    queryKey: ["registry", "get", config.kind, id, scope.repo],
    queryFn: () => api.registryGet(config.kind, id, scope.repo),
  });
  return (
    <Reveal loading={query.isPending} fallback={<Skeleton rows={6} />}>
    {query.error && <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />}
    {query.data && !query.isPlaceholderData && <RegistryEditor
      key={`${id}:${scope.scope}:${scope.repo ?? "none"}`}
      kind={config.kind}
      noun={config.noun}
      entry={query.data}
      fields={config.fields}
      template={config.template}
      above={config.above}
      below={config.below}
      onSaved={(saved) => navigate(config.tab, saved)}
      onDeleted={onDeleted}
    />}
    </Reveal>
  );
}

function RegistryContent({
  config,
  selected,
  blurb,
  actions,
  footer,
}: {
  config: RegistryConfig;
  selected: string | null;
  blurb?: string;
  actions?: ReactNode;
  footer?: ReactNode;
}) {
  const { scope } = useScope();
  const [creating, setCreating] = useState(false);
  const [template, setTemplate] = useState(config.template);
  const list = useLiveQuery({
    queryKey: ["registry", "list", config.kind, scope.repo],
    queryFn: () => api.registryList(config.kind, scope.repo),
  });
  const select = (id: string) => {
    setCreating(false);
    navigate(config.tab, id);
  };
  const showNew = creating && selected === null;
  return (
    <PageLayout>
      <PageTitle title={config.title} blurb={blurb} actions={actions} />
      {list.error && <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />}
      {list.data && <ProblemList problems={list.data.problems ?? []} />}
      {list.data && <WarningList warnings={list.data.warnings ?? []} />}
      <div className="grid min-w-0 grid-cols-1 items-start gap-5 @min-[760px]/page:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <RegistryList
          title={config.title}
          noun={config.noun}
          items={list.data?.items}
          loading={list.isPending}
          selected={showNew ? null : selected}
          describe={config.describe}
          mark={config.mark}
          compact={config.compact}
          onSelect={select}
          onNew={() => {
            setTemplate(config.seed?.(config.template) ?? config.template);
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
              template={template}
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
      {footer}
    </PageLayout>
  );
}

export function RegistryPage(props: Parameters<typeof RegistryContent>[0]) {
  const { scope } = useScope();
  return <RefreshBoundary key={`${scope.scope}:${scope.repo}`}><RegistryContent {...props} /></RefreshBoundary>;
}
