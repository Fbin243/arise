import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, problemsOf } from "../api";
import type { InspectionView } from "../api";
import { EmptyState, ErrorState, ProblemList, Skeleton } from "../components/EmptyState";
import { ActionLabel } from "../components/Icon";
import { FilterBar } from "../components/FilterBar";
import { IntegrationCard } from "../components/extensions/IntegrationCard";
import { PackCard } from "../components/extensions/PackCard";
import { PackInstall } from "../components/extensions/PackInstall";
import { TrustPanel } from "../components/extensions/TrustPanel";
import { PageLayout, PageTitle } from "../components/Page";
import { Pager, usePaging } from "../components/Pager";
import { Reveal } from "../components/Reveal";
import { anchorOf, groupExtensions, packMatches, packText } from "../extensions-model";
import type { Route } from "../router";
import { useScope } from "../scope";
import { button, hint } from "../ui";
import { RefreshBoundary, useLiveQuery } from "../refresh-guard";

function SectionTitle({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 border-b border-line pb-2">
      <h2 className="m-0 text-base font-medium">{title}</h2>
      <span className="ml-auto flex flex-wrap gap-2">{children}</span>
    </div>
  );
}

function VerifyResults({ results }: { results: { id: string; version: string; ok: boolean; problems: string[] }[] }) {
  if (results.length === 0) return <p className={hint}>No installed packs to verify.</p>;
  const bad = results.filter((r) => !r.ok);
  if (bad.length === 0) return <p className={hint}>All {results.length} installed pack(s) verified.</p>;
  return <ProblemList problems={bad.map((r) => `${r.id}@${r.version}: ${r.problems.join("; ")}`)} />;
}

function useReveal(route: Route, ready: boolean): void {
  useEffect(() => {
    if (route.id === null || !ready) return;
    document.getElementById(anchorOf(route.id))?.scrollIntoView({ block: "center" });
  }, [route.id, ready]);
}

function ExtensionsContent({ route }: { route: Route }) {
  const { scope } = useScope();
  const [review, setReview] = useState<InspectionView | null>(null);
  const [text, setText] = useState("");
  const integrations = useLiveQuery({ queryKey: ["integrations", scope.repo], queryFn: () => api.integrations(scope.repo) });
  const packs = useLiveQuery({ queryKey: ["packs", scope.repo], queryFn: () => api.packs(scope.repo) });
  const outdated = useQuery({
    queryKey: ["packs", "outdated", scope.scope, scope.repo],
    queryFn: () => api.outdatedPacks(scope),
    retry: false,
    enabled: false,
  });
  const verify = useMutation({ mutationFn: () => api.verifyPacks(scope) });
  const items = integrations.data?.items;
  const all = packs.data?.packs;
  const { groups, installed } = useMemo(() => groupExtensions(items ?? [], all ?? []), [items, all]);
  const shown = useMemo(() => installed.filter((pack) => packMatches(pack, text)), [installed, text]);
  const paging = usePaging(shown, "Installed packs", text, packText);
  const newer = new Set((outdated.data?.items ?? []).filter((item) => item.newer).map((item) => item.id));
  useReveal(route, items !== undefined && all !== undefined);
  return (
    <PageLayout>
      <PageTitle
        title="Extensions"
        blurb="Built-in integrations and installable packs. An integration switch also controls its bundled pack. Pack scripts run with your permissions; arise does not sandbox them."
      />
      <SectionTitle title="Built-in integrations" />
      {integrations.error && <ErrorState message={integrations.error.message} onRetry={() => void integrations.refetch()} />}
      <Reveal loading={integrations.isPending} fallback={<Skeleton rows={3} />}>
        {integrations.data && groups.length === 0 && <EmptyState title="No built-in integrations" />}
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {groups.map(({ ext, bundled }) => (
            <IntegrationCard key={ext.id} ext={ext} bundled={bundled} />
          ))}
        </ul>
      </Reveal>
      <SectionTitle title="Installed packs">
        <button type="button" className={button} disabled={verify.isPending} onClick={() => verify.mutate()}>
          <ActionLabel icon="check" label="Verify all" showLabel />
        </button>
        <button type="button" className={button} disabled={outdated.isFetching} onClick={() => void outdated.refetch()}>
          <ActionLabel icon="refresh" label="Check updates" showLabel />
        </button>
      </SectionTitle>
      <PackInstall onInspect={setReview} />
      {review !== null && <TrustPanel view={review} onDone={() => setReview(null)} />}
      {verify.data && <VerifyResults results={verify.data.results} />}
      {verify.error && <ProblemList problems={problemsOf(verify.error)} />}
      {outdated.error && <ProblemList problems={problemsOf(outdated.error)} />}
      {packs.error && <ErrorState message={packs.error.message} onRetry={() => void packs.refetch()} />}
      <Reveal loading={packs.isPending} fallback={<Skeleton rows={3} />}>
        {installed.length > 0 && (
          <FilterBar
            query={text}
            onQuery={setText}
            label="Search packs"
            placeholder="Search id, description, provides…"
            shown={shown.length}
            total={installed.length}
          />
        )}
        {packs.data && installed.length === 0 && (
          <EmptyState title="No packs installed" hint="Paste a source above, for example github:owner/repo/pack@v1.0.0." />
        )}
        {installed.length > 0 && shown.length === 0 && <EmptyState title="No matching packs" hint="Change the search." />}
        <ul ref={paging.findRef} className="m-0 flex list-none flex-col gap-3 p-0">
          {paging.rows.map((pack) => (
            <PackCard
              key={pack.id}
              pack={pack}
              newer={newer.has(pack.id)}
              integrations={items ?? []}
              onInspect={setReview}
              find={paging.findProps(pack)}
            />
          ))}
        </ul>
        <Pager {...paging.pager} />
      </Reveal>
    </PageLayout>
  );
}

export function ExtensionsPage({ route }: { route: Route }) {
  const { scope } = useScope();
  return <RefreshBoundary key={`${scope.scope}:${scope.repo}`}><ExtensionsContent route={route} /></RefreshBoundary>;
}
