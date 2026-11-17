import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { navigate, type Route } from "../router";
import { useScope } from "../scope";
import { EmptyState, ErrorState } from "../components/EmptyState";
import { Board } from "./QuestBoard";
import { Detail } from "./QuestDetail";
import { NewQuest } from "./NewQuest";

const backdrop = "fixed inset-0 z-9 cursor-default bg-[rgba(4,5,8,0.55)] backdrop-blur-[2px]";

function Stat({ label, value, alert = false }: { label: string; value: string; alert?: boolean }) {
  const tone = alert ? "border-bad/50 bg-bad/10 text-bad" : "border-line bg-panel text-muted";
  return (
    <span className={`rounded-full border px-3 py-1 text-sm ${tone}`}>
      <b className={alert ? "text-bad" : "text-fg"}>{value}</b> {label}
    </span>
  );
}

export function QuestsPage({ route }: { route: Route }) {
  const { scope } = useScope();
  const quests = useQuery({ queryKey: ["quests"], queryFn: api.quests, refetchInterval: 15000 });
  const all = quests.data ?? [];
  const list = scope.repo === null ? all : all.filter((q) => q.repoId === scope.repo);
  const total = list.reduce((s, q) => s + q.costUsd, 0);
  const needs = list.filter((q) => q.lane === "needs_you").length;
  const hunting = list.filter((q) => q.lane === "working").length;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Stat label="need you" value={String(needs)} alert={needs > 0} />
        <Stat label="hunting" value={String(hunting)} />
        <Stat label="spent" value={`$${total.toFixed(2)}`} />
      </div>
      <NewQuest />
      {quests.error && <ErrorState message={quests.error.message} onRetry={() => void quests.refetch()} />}
      {quests.data && list.length === 0 && (
        <EmptyState title="No quests yet" hint="Describe a task above and pick a pipeline to start the first quest." />
      )}
      <Board quests={list} onOpen={(id) => navigate("quests", id)} open={route.id} />
      {route.id && (
        <>
          <button type="button" aria-label="Close quest" className={backdrop} onClick={() => navigate("quests")} />
          <Detail id={route.id} onClose={() => navigate("quests")} />
        </>
      )}
    </div>
  );
}
