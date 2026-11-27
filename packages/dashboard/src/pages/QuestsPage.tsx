import { useMemo, useState } from "react";
import { ActionLabel } from "../components/Icon";
import { useQuery } from "@tanstack/react-query";
import { api, type Lane, type Quest } from "../api";
import { matchesQuery } from "../filter";
import { LANES } from "../lanes";
import { navigate, type Route } from "../router";
import { useScope } from "../scope";
import { EmptyState, ErrorState } from "../components/EmptyState";
import { FilterBar } from "../components/FilterBar";
import { FilterSelect, PageLayout, PageTitle } from "../components/Page";
import { Pager, usePaging } from "../components/Pager";
import { ghostButton, label } from "../ui";
import { Board } from "./QuestBoard";
import { Detail } from "./QuestDetail";
import { NewQuest } from "./NewQuest";

type LaneFilter = Lane | "all";
const LANE_FILTERS: readonly LaneFilter[] = ["all", ...LANES.map((l) => l.id)];
const LANE_LABELS: Record<LaneFilter, string> = {
  all: "All",
  needs_you: "Penalty zone",
  working: "Hunting",
  waiting: "Waiting",
  ready: "Ready",
  cleared: "Cleared",
};

function Stat({ name, value, alert = false }: { name: string; value: string; alert?: boolean }) {
  return (
    <div
      className={`flex min-w-28 flex-col gap-1 max-sm:min-w-0 max-sm:flex-1 border-l-2 px-3 py-0.5 ${alert ? "border-bad" : "border-line-2"}`}
    >
      <dt className={`${label} ${alert ? "text-bad" : ""}`}>{name}</dt>
      <dd className={`m-0 font-mono text-2xl leading-none ${alert ? "text-bad" : "text-fg"}`}>{value}</dd>
    </div>
  );
}

const openQuest = (id: string) => navigate("quests", id);
const questText = (quest: Quest) => [quest.id.slice(0, 8), quest.title, quest.branch, quest.status, quest.stage, quest.needsHumanReason, `$${quest.costUsd.toFixed(2)}`].join("\n");

function QuestList() {
  const { scope } = useScope();
  const quests = useQuery({ queryKey: ["quests"], queryFn: api.quests, refetchInterval: 15000 });
  const [query, setQuery] = useState("");
  const [lane, setLane] = useState<LaneFilter>("all");
  const all = quests.data ?? [];
  const scoped = useMemo(() => scope.repo === null ? all : all.filter((q) => q.repoId === scope.repo), [all, scope.repo]);
  const list = useMemo(() => scoped.filter(
    (q) => (lane === "all" || q.lane === lane) && matchesQuery(query, q.title, q.id, q.branch, q.status, q.stage, q.needsHumanReason),
  ), [scoped, lane, query]);
  const paging = usePaging(list, "Quests", `${query}|${lane}|${scope.repo ?? ""}`, questText);
  const total = list.reduce((s, q) => s + q.costUsd, 0);
  const needs = list.filter((q) => q.lane === "needs_you").length;
  const hunting = list.filter((q) => q.lane === "working").length;
  return (
    <PageLayout>
      <PageTitle
        title="Quests"
        actions={
          <dl className="m-0 flex flex-wrap gap-y-3 max-sm:w-full">
            <Stat name="Need you" value={String(needs)} alert={needs > 0} />
            <Stat name="Hunting" value={String(hunting)} />
            <Stat name="Spent" value={`$${total.toFixed(2)}`} />
          </dl>
        }
      />
      <NewQuest />
      {quests.error && <ErrorState message={quests.error.message} onRetry={() => void quests.refetch()} />}
      {scoped.length > 0 && (
        <FilterBar
          query={query}
          onQuery={setQuery}
          label="Search quests"
          placeholder="Search title, id, branch, status…"
          shown={list.length}
          total={scoped.length}
        >
          <FilterSelect label="Lane" value={lane} options={LANE_FILTERS} labels={LANE_LABELS} onChange={setLane} />
        </FilterBar>
      )}
      {quests.data && scoped.length === 0 && <EmptyState title="No quests yet" />}
      {scoped.length > 0 && list.length === 0 && (
        <EmptyState
          title="No matching quests"
          action={
            <button
              type="button"
              className={ghostButton}
              onClick={() => {
                setQuery("");
                setLane("all");
              }}
            >
              <ActionLabel icon="close" label="Clear filters" />
            </button>
          }
        />
      )}
      <div ref={paging.findRef}><Board quests={paging.rows} onOpen={openQuest} open={null} findProps={paging.findProps} busy={quests.isPending} /></div>
      <Pager {...paging.pager} />
    </PageLayout>
  );
}

export function QuestsPage({ route }: { route: Route }) {
  if (route.id !== null) return <PageLayout><Detail key={route.id} id={route.id} onClose={() => navigate("quests")} /></PageLayout>;
  return <QuestList />;
}
