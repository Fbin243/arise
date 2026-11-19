import { useState, type ReactNode } from "react";
import { navigate, type Route } from "../router";
import { ghostButton, primaryButton } from "../ui";
import { PageTitle } from "./Page";
import { RegistryEditor } from "./RegistryEditor";
import { RegistryDetail, type RegistryConfig } from "./RegistryPage";

function Back({ config, onBack }: { config: RegistryConfig; onBack: () => void }) {
  return (
    <button type="button" data-back="" className={ghostButton} onClick={onBack}>
      Back to {config.title.toLowerCase()}
    </button>
  );
}

export function EditButton({ config, id }: { config: RegistryConfig; id: string }) {
  return (
    <button type="button" data-nav-open="" className={ghostButton} aria-label={`Edit ${id}`} onClick={() => navigate(config.tab, id)}>
      Edit
    </button>
  );
}

export function ManagedPage({ config, route, children }: { config: RegistryConfig; route: Route; children: ReactNode }) {
  const [creating, setCreating] = useState(false);
  if (creating) {
    return (
      <div>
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
      </div>
    );
  }
  if (route.id !== null) {
    return (
      <div>
        <PageTitle title={route.id} actions={<Back config={config} onBack={() => navigate(config.tab)} />} />
        <RegistryDetail config={config} id={route.id} onDeleted={() => navigate(config.tab)} />
      </div>
    );
  }
  return (
    <div>
      <PageTitle
        title={config.title}
        actions={
          <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
            New {config.noun}
          </button>
        }
      />
      {children}
    </div>
  );
}
