import { IconButton } from "./IconButton";
import { useState, type ReactNode } from "react";
import { navigate, type Route } from "../router";
import { PageLayout, PageTitle } from "./Page";
import { RegistryEditor } from "./RegistryEditor";
import { RegistryDetail, type RegistryConfig } from "./RegistryPage";
import { RefreshBoundary } from "../refresh-guard";
import { useScope } from "../scope";

function Back({ config, onBack }: { config: RegistryConfig; onBack: () => void }) {
  return (
    <IconButton icon="back" label={`Back to ${config.title.toLowerCase()}`} data-back="" onClick={onBack} />
  );
}

export function EditButton({ config, id }: { config: RegistryConfig; id: string }) {
  return (
    <IconButton icon="edit" label={`Edit ${id}`} title="Edit" data-nav-open="" onClick={() => navigate(config.tab, id)} />
  );
}

function ManagedContent({ config, route, children }: { config: RegistryConfig; route: Route; children: ReactNode }) {
  const [creating, setCreating] = useState(false);
  if (creating) {
    return (
      <PageLayout>
        <PageTitle title={`New ${config.noun}`} actions={<Back config={config} onBack={() => setCreating(false)} />} />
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
      </PageLayout>
    );
  }
  if (route.id !== null) {
    return (
      <PageLayout>
        <PageTitle title={route.id} actions={<Back config={config} onBack={() => navigate(config.tab)} />} />
        <RegistryDetail config={config} id={route.id} onDeleted={() => navigate(config.tab)} />
      </PageLayout>
    );
  }
  return (
    <PageLayout>
      <PageTitle
        title={config.title}
        actions={
          <IconButton icon="plus" label={`New ${config.noun}`} tone="primary" onClick={() => setCreating(true)} />
        }
      />
      {children}
    </PageLayout>
  );
}

export function ManagedPage(props: Parameters<typeof ManagedContent>[0]) {
  const { scope } = useScope();
  return <RefreshBoundary key={`${scope.scope}:${scope.repo}:${props.route.id}`}><ManagedContent {...props} /></RefreshBoundary>;
}
