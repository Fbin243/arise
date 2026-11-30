import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, type ChannelTarget } from "../api";
import { navigate } from "../router";
import { ghostButton, hint, surface } from "../ui";
import { Badge } from "./Badge";
import { Pager, usePaging } from "./Pager";

export function targetText(target: ChannelTarget): string {
  return [target.id, target.kind, target.owner ?? "", target.receives ? "receives" : "send only", target.running ? "running" : "not running"].join("\n");
}

const KIND_LABEL: Record<ChannelTarget["kind"], string> = { local: "built in", extra: "built in", integration: "integration" };

export function ChannelTargetList({ targets, query }: { targets: readonly ChannelTarget[]; query: string }) {
  const shown = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter((term) => term !== "");
    return targets.filter((target) => {
      const text = targetText(target).toLowerCase();
      return terms.every((term) => text.includes(term));
    });
  }, [targets, query]);
  const paging = usePaging(shown, "Built in channels", query, targetText);
  if (targets.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" aria-label="Built in and integration channels">
      <h2 className="text-md font-medium">{`Built in and integration channels (read only) (${String(shown.length)})`}</h2>
      <ul ref={paging.findRef} className="m-0 flex list-none flex-col gap-2 p-0">
        {paging.rows.map((target) => (
          <li key={target.id} {...paging.findProps(target)} className={`${surface} flex flex-wrap items-center gap-2 p-3`}>
            <span className="font-mono text-sm">{target.id}</span>
            <Badge>{KIND_LABEL[target.kind]}</Badge>
            <span className={hint}>{target.receives ? "send and receive" : "send only"}</span>
            {target.kind === "integration" && <Badge tone={target.running ? "ok" : "warn"}>{target.running ? "running" : "not running"}</Badge>}
            {target.owner !== null && <span className={hint}>{`from ${target.owner}`}</span>}
            {target.kind === "integration" && (
              <button type="button" className={`${ghostButton} ml-auto`} onClick={() => navigate("integrations")}>
                Open integrations
              </button>
            )}
          </li>
        ))}
      </ul>
      <Pager {...paging.pager} />
    </section>
  );
}

const NONE: readonly ChannelTarget[] = [];

export function ChannelTargets({ query }: { query: string }) {
  const result = useQuery({ queryKey: ["channel-targets"], queryFn: api.channelTargets, refetchInterval: 30000 });
  return <ChannelTargetList targets={result.data?.items ?? NONE} query={query} />;
}
