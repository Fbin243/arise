import { useState } from "react";
import { filesHash } from "../../router";
import { ghostButton, num } from "../../ui";
import { Collapsible } from "../Collapsible";
import { useWorkdirChanges } from "./use-workdir";
import { summaryOf, WorkdirBrowser } from "./WorkdirBrowser";

interface Props {
  questId: string;
  live: boolean;
}

function Title({ questId }: { questId: string }) {
  const changes = useWorkdirChanges(questId, false);
  const summary = summaryOf(changes.data);
  if (!summary) return <>Changes</>;
  return (
    <>
      Changes
      <span className={`${num} text-xs font-normal text-muted`}>
        · {summary.files} {summary.files === 1 ? "file" : "files"} <span className="text-ok">+{summary.added}</span> <span className="text-bad">−{summary.deleted}</span>
      </span>
    </>
  );
}

export function ChangesPanel({ questId, live }: Props) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const page = filesHash(questId, path ?? "");
  return (
    <Collapsible title={<Title questId={questId} />} open={open} onToggle={setOpen}>
      {open && (
        <WorkdirBrowser
          questId={questId}
          live={live}
          path={path}
          onPath={setPath}
          layout="panel"
          actions={<a className={ghostButton} href={page}>Open full view</a>}
        />
      )}
    </Collapsible>
  );
}
