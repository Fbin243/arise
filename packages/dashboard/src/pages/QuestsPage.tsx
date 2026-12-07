import { IconButton } from "../components/IconButton";
import { useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Lane, Quest } from "../api";
import { matchesQuery } from "../filter";
import { asRecord, asString } from "../json";
import { LANES } from "../lanes";
import { questListOptions, useQuestFallback } from "../quest-queries";
import { QuestComposerRequest } from "../quest-composer-request";
import { navigate, type Route } from "../router";
import { useScope } from "../scope";
import { EmptyState, ErrorState } from "../components/EmptyState";
import { FilterBar } from "../components/FilterBar";
import { FilterSelect, PageLayout, PageTitle } from "../components/Page";
import { usePagingFind } from "../paging-find";
import { ghostButton, label } from "../ui";
import { Board } from "./QuestBoard";
import { SessionList } from "./SessionsPage";
import { Detail } from "./QuestDetail";
import { NewQuest } from "./NewQuest";

type LaneFilter = Lane | "all";
const LANE_FILTERS: readonly LaneFilter[] = ["all", ...LANES.map((l) => l.id)];
const LANE_LABELS: Record<LaneFilter, string> = {
  all: "All",
  needs_you: "Penalty zone",
  working: "Hunting",
  waiting: "Waiting",
  done: "Done",
  terminated: "Terminated",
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

type QuestView = "board" | "sessions";
interface ViewProps {
  view: QuestView;
  onView: (view: QuestView) => void;
}

const VIEWS: readonly { id: QuestView; label: string }[] = [
  { id: "board", label: "Board" },
  { id: "sessions", label: "Sessions" },
];

function ViewToggle({ view, onView }: ViewProps) {
  return (
    <div className="flex gap-1" role="group" aria-label="Quests view">
      {VIEWS.map((item) => (
        <button key={item.id} type="button" className={ghostButton} aria-pressed={view === item.id} onClick={() => onView(item.id)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

function SessionsView({ view, onView }: ViewProps) {
  return (
    <PageLayout>
      <PageTitle title="Quests" />
      <ViewToggle view={view} onView={onView} />
      <SessionList />
    </PageLayout>
  );
}

let rememberedView: QuestView = "board";

function QuestsHome() {
  const completeComposerRequest = useContext(QuestComposerRequest);
  const [selectedView, setView] = useState<QuestView>(rememberedView);
  const view = completeComposerRequest === null ? selectedView : "board";
  const change = (next: QuestView) => {
    rememberedView = next;
    setView(next);
  };
  useLayoutEffect(() => {
    if (completeComposerRequest === null) return;
    rememberedView = "board";
    setView("board");
    document.querySelector<HTMLInputElement>("[data-shortcut-target='quest-prompt']")?.focus();
    completeComposerRequest();
  }, [completeComposerRequest]);
  return view === "sessions" ? <SessionsView view={view} onView={change} /> : <QuestList view={view} onView={change} />;
}

const openQuest = (id: string) => navigate("quests", id);
const questText = (quest: Quest) => [quest.id.slice(0, 8), quest.title, quest.branch, quest.status, quest.stage, quest.needsHumanReason, `$${quest.costUsd.toFixed(2)}`].join("\n");

interface QuestFilters {
  query: string;
  lane: LaneFilter;
}

const DEFAULT_FILTERS: QuestFilters = { query: "", lane: "all" };

function readQuestFilters(state: unknown): QuestFilters {
  const saved = asRecord(state);
  return {
    query: asString(saved["questSearch"]),
    lane: LANE_FILTERS.find((lane) => lane === saved["questLane"]) ?? DEFAULT_FILTERS.lane,
  };
}

function useQuestFilters() {
  const [filters, setFilters] = useState(() => readQuestFilters(window.history.state));
  useEffect(() => {
    const sync = () => setFilters(readQuestFilters(window.history.state));
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, []);
  function save(update: Partial<QuestFilters>) {
    const state = { ...asRecord(window.history.state) };
    const next = { ...readQuestFilters(state), ...update };
    if (next.query === DEFAULT_FILTERS.query) delete state["questSearch"];
    else state["questSearch"] = next.query;
    if (next.lane === DEFAULT_FILTERS.lane) delete state["questLane"];
    else state["questLane"] = next.lane;
    window.history.replaceState(state, "");
    setFilters(next);
  }
  return {
    ...filters,
    setQuery: (query: string) => save({ query }),
    setLane: (lane: LaneFilter) => save({ lane }),
    clearFilters: () => save(DEFAULT_FILTERS),
  };
}

function QuestList({ view, onView }: ViewProps) {
  const { scope } = useScope();
  const quests = useQuery({ ...questListOptions, ...useQuestFallback() });
  const { query, lane, setQuery, setLane, clearFilters } = useQuestFilters();
  const all = quests.data ?? [];
  const scoped = useMemo(() => scope.repo === null ? all : all.filter((q) => q.repoId === scope.repo), [all, scope.repo]);
  const list = useMemo(() => scoped.filter(
    (q) => (lane === "all" || q.lane === lane) && matchesQuery(query, q.title, q.id, q.branch, q.status, q.stage, q.needsHumanReason),
  ), [scoped, lane, query]);
  const find = usePagingFind(list, questText, 1);
  const reveal = find.page === null ? null : list[find.page - 1]?.id ?? null;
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
      <ViewToggle view={view} onView={onView} />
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
          action={<IconButton icon="close" label="Clear filters" onClick={clearFilters} />}
        />
      )}
      <div ref={find.findRef}>
        <Board key={`${lane}|${scope.repo ?? ""}`} quests={list} onOpen={openQuest} open={null} findProps={find.findProps} reveal={reveal} busy={quests.isPending} />
      </div>
    </PageLayout>
  );
}

export function QuestsPage({ route }: { route: Route }) {
  if (route.id !== null) return <Detail key={`${route.id}/${route.view ?? ""}`} id={route.id} initialPath={route.view === "files" ? new URLSearchParams(window.location.hash.split("?")[1]).get("path") : null} onClose={() => navigate("quests")} />;
  return <QuestsHome />;
}
