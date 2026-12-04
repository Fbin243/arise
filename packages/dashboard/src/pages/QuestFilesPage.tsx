import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { WorkdirBrowser } from "../components/changes/WorkdirBrowser";
import { PageTitle } from "../components/Page";
import { questDetailOptions, useQuestFallback } from "../quest-queries";
import { buildHash, filesHash, hashParam } from "../router";
import { shortTitle } from "../title";
import { ghostButton, reason } from "../ui";

function initialPath(): string | null {
  const value = hashParam(window.location.hash, "path");
  return value === null || value === "" ? null : value;
}

export function QuestFilesPage({ id }: { id: string }) {
  const { data, error } = useQuery({ ...questDetailOptions(id), ...useQuestFallback() });
  const [path, setPath] = useState<string | null>(initialPath);
  const choose = useCallback((next: string | null) => {
    setPath(next);
    window.history.replaceState(window.history.state, "", filesHash(id, next ?? ""));
  }, [id]);
  const title = data ? shortTitle(data.title) : id;
  return (
    <section aria-label="Quest files" className="min-w-0">
      <PageTitle
        title={`Files · ${title}`}
        blurb={data?.worktree ?? undefined}
        actions={<a className={ghostButton} href={buildHash("quests", id)}>← Back to quest</a>}
      />
      {error && <p role="alert" className={reason}>{error.message}</p>}
      <WorkdirBrowser questId={id} live={data?.activity === "active"} path={path} onPath={choose} layout="page" />
    </section>
  );
}
