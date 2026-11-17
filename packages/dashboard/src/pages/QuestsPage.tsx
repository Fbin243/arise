import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { navigate, type Route } from "../router";
import { useScope } from "../scope";
import { EmptyState, ErrorState } from "../components/EmptyState";
import { PageTitle } from "../components/Page";
import { backdrop, label } from "../ui";
import { Board } from "./QuestBoard";
import { Detail } from "./QuestDetail";
import { NewQuest } from "./NewQuest";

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
      {quests.data && list.length === 0 && <EmptyState title="No quests yet" />}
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
